/**
 * Minimal WebDAV client (GET, PUT, DELETE, MKCOL, PROPFIND).
 *
 * Each device only ever writes its own file, so no conditional requests (If-Match)
 * are needed – this works with every WebDAV server, proxy or compression setup.
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

/** Upper bound for a folder listing (PROPFIND answer). */
export const FYS_TABLISTSYNC_LISTING_BYTES = 5 * 1024 * 1024;

function fysTooLarge( path ) {
	return Object.assign( new Error( `File too large: ${ path || '/' }` ), { fysCode: 'too_large' } );
}

/**
 * Read a response body as text, but stop at maxBytes (Content-Length is checked first, the stream as well).
 *
 * @param {Response} res      Response.
 * @param {number}   maxBytes Limit.
 * @param {string}   path     For the error message.
 * @return {Promise<string>}
 */
export async function fysReadLimited( res, maxBytes, path ) {
	const declared = Number( res.headers && res.headers.get ? res.headers.get( 'Content-Length' ) : 0 ) || 0;
	if ( declared > maxBytes ) {
		throw fysTooLarge( path );
	}
	if ( ! res.body || ! res.body.getReader ) {
		const text = await res.text();
		if ( text.length > maxBytes ) {
			throw fysTooLarge( path );
		}
		return text;
	}
	const reader = res.body.getReader();
	const chunks = [];
	let total = 0;
	for ( ;; ) {
		const { done, value } = await reader.read();
		if ( done ) {
			break;
		}
		total += value.byteLength;
		if ( total > maxBytes ) {
			reader.cancel().catch( () => {} );
			throw fysTooLarge( path );
		}
		chunks.push( value );
	}
	const all = new Uint8Array( total );
	let offset = 0;
	for ( const c of chunks ) {
		all.set( c, offset );
		offset += c.byteLength;
	}
	return new TextDecoder().decode( all );
}

export class FysTablistsyncHttpError extends Error {
	constructor( status, method, path ) {
		super( `WebDAV ${ method } ${ path || '/' } → HTTP ${ status }` );
		this.status = status;
		this.fysCode = status === 401 || status === 403 ? 'auth_failed' : status === 404 ? 'not_found' : 'http_error';
	}
}

function fysUtf8B64( text ) {
	let bin = '';
	new TextEncoder().encode( text ).forEach( ( b ) => {
		bin += String.fromCharCode( b );
	} );
	return btoa( bin );
}

function fysDecodeXml( text ) {
	return text
		.replace( /&lt;/g, '<' )
		.replace( /&gt;/g, '>' )
		.replace( /&quot;/g, '"' )
		.replace( /&apos;/g, "'" )
		.replace( /&#(\d+);/g, ( m, n ) => String.fromCharCode( Number( n ) ) )
		.replace( /&amp;/g, '&' );
}

/**
 * Tolerant PROPFIND parser (namespace prefixes vary between servers; no DOMParser in service workers).
 *
 * @param {string} xml Multistatus response.
 * @return {Array<{href: string, name: string, isDir: boolean, etag: string, modified: string}>}
 */
export function fysParsePropfind( xml ) {
	const out = [];
	const responses = xml.match( /<(?:[\w-]+:)?response\b[^>]*>[\s\S]*?<\/(?:[\w-]+:)?response>/gi ) || [];
	const pick = ( block, tag ) => {
		const m = block.match( new RegExp( `<(?:[\\w-]+:)?${ tag }\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${ tag }>`, 'i' ) );
		return m ? fysDecodeXml( m[ 1 ].trim() ) : '';
	};
	for ( const block of responses ) {
		const href = pick( block, 'href' );
		if ( ! href ) {
			continue;
		}
		let path;
		try {
			path = decodeURIComponent( new URL( href, 'http://x' ).pathname );
		} catch ( e ) {
			path = href;
		}
		const isDir = /<(?:[\w-]+:)?collection\b/i.test( block );
		const name = path.replace( /\/+$/, '' ).split( '/' ).pop();
		out.push( { href: path, name, isDir, etag: pick( block, 'getetag' ), modified: pick( block, 'getlastmodified' ), size: Number( pick( block, 'getcontentlength' ) ) || 0 } );
	}
	return out;
}

export class FysTablistsyncWebdav {
	/**
	 * @param {{webdavUrl: string, username: string, password: string}} conn Connection.
	 * @param {Function} [fetchImpl] Injectable fetch (tests).
	 */
	constructor( conn, fetchImpl ) {
		this.base = String( conn.webdavUrl || '' ).trim().replace( /\/+$/, '' ) + '/';
		this.auth = 'Basic ' + fysUtf8B64( `${ conn.username }:${ conn.password }` );
		this.fetch = fetchImpl || ( ( ...a ) => fetch( ...a ) );
	}

	url( path ) {
		return this.base + String( path || '' ).split( '/' ).filter( Boolean ).map( encodeURIComponent ).join( '/' );
	}

	async request( method, path, { body, headers = {} } = {} ) {
		try {
			return await this.fetch( this.url( path ) + ( method === 'MKCOL' || ( method === 'PROPFIND' && path ) ? '/' : '' ), {
				method,
				body,
				headers: { Authorization: this.auth, ...headers },
				cache: 'no-store',
				credentials: 'omit',
			} );
		} catch ( err ) {
			throw Object.assign( new Error( `Network error: ${ err.message }` ), { fysCode: 'network_error' } );
		}
	}

	/** Check reachability and login on the WebDAV root. */
	async test() {
		const res = await this.request( 'PROPFIND', '', { headers: { Depth: '0' } } );
		if ( res.status === 207 || res.ok ) {
			return true;
		}
		throw new FysTablistsyncHttpError( res.status, 'PROPFIND', '' );
	}

	/** @return {Promise<Array>} Entries of a folder (without the folder itself); [] if it does not exist. */
	async list( folder ) {
		const body = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getetag/><d:getlastmodified/><d:getcontentlength/></d:prop></d:propfind>';
		const res = await this.request( 'PROPFIND', folder, { body, headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' } } );
		if ( res.status === 404 ) {
			return [];
		}
		if ( res.status !== 207 ) {
			throw new FysTablistsyncHttpError( res.status, 'PROPFIND', folder );
		}
		const folderName = String( folder ).split( '/' ).filter( Boolean ).pop();
		return fysParsePropfind( await fysReadLimited( res, FYS_TABLISTSYNC_LISTING_BYTES, folder ) ).filter( ( e ) => ! ( e.isDir && e.name === folderName ) );
	}

	/**
	 * @param {string} path     File.
	 * @param {number} maxBytes Largest accepted size (default 20 MB).
	 * @return {Promise<string|null>} File content, null if missing.
	 */
	async get( path, maxBytes = 20 * 1024 * 1024 ) {
		const res = await this.request( 'GET', path );
		if ( res.status === 404 ) {
			return null;
		}
		if ( ! res.ok ) {
			throw new FysTablistsyncHttpError( res.status, 'GET', path );
		}
		return fysReadLimited( res, maxBytes, path );
	}

	async put( path, text ) {
		const res = await this.request( 'PUT', path, { body: text, headers: { 'Content-Type': 'application/json; charset=utf-8' } } );
		if ( ! res.ok ) {
			throw new FysTablistsyncHttpError( res.status, 'PUT', path );
		}
	}

	async remove( path ) {
		const res = await this.request( 'DELETE', path );
		if ( ! res.ok && res.status !== 404 ) {
			throw new FysTablistsyncHttpError( res.status, 'DELETE', path );
		}
	}

	/** Create a folder (and its parents). */
	async ensureFolder( folder ) {
		let current = '';
		for ( const part of String( folder ).split( '/' ).filter( Boolean ) ) {
			current += ( current ? '/' : '' ) + part;
			const res = await this.request( 'MKCOL', current );
			if ( ! [ 200, 201, 204, 301, 302, 405 ].includes( res.status ) ) {
				throw new FysTablistsyncHttpError( res.status, 'MKCOL', current );
			}
		}
	}

	/** PUT; creates the folder on demand if the server reports it missing. */
	async putCreating( folder, name, text ) {
		try {
			await this.put( `${ folder }/${ name }`, text );
		} catch ( err ) {
			if ( ! [ 404, 409 ].includes( err.status ) ) {
				throw err;
			}
			await this.ensureFolder( folder );
			await this.put( `${ folder }/${ name }`, text );
		}
	}
}
