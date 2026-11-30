/**
 * Device file: build, serialise and parse "fys-tablistsync/1".
 *
 * Key order is part of the format (readability in an editor):
 *   geraet { name, id, browser, system } → format → aktualisiert → verschluesselt → inhalt
 *   → arbeitsbereiche [ { fenster, id, name, tabs: [ { url, titel, angeheftet, icon } ] } ]
 *   → lesezeichen [ { ordner, id, eintraege: [ { url, titel, icon, id } | { ordner, id, eintraege } ] } ]
 *   → icons { key: dataUrl }
 *
 * One entry in "arbeitsbereiche" per window – or per Vivaldi workspace within a window,
 * if the browser exposes workspaces to extensions (id = workspace id, else null).
 * "inhalt" (since 2.0) lists what the device transfers: "tabs", "lesezeichen". Missing = [ "tabs" ] (1.x).
 * "lesezeichen" (since 2.0) is the bookmark tree from the top-level folders down; absent if not transferred.
 * Both additions are ignored by 1.x readers, so the format string stays "fys-tablistsync/1".
 * Encrypted: arbeitsbereiche + lesezeichen + icons are replaced by "daten" (see crypto.js).
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysCheckEnvelope, fysDecrypt, fysEncrypt } from './crypto.js';

export const FYS_TABLISTSYNC_FORMAT = 'fys-tablistsync/1';

/** Content kinds a device can transfer (values of "inhalt"). */
export const FYS_TABLISTSYNC_KINDS = Object.freeze( [ 'tabs', 'lesezeichen' ] );

/** Limits for remote bookmark trees (never trust remote data). */
export const FYS_TABLISTSYNC_BOOKMARK_LIMITS = Object.freeze( { depth: 30, entries: 50000 } );

/** Limits for remote tabs and icons. */
export const FYS_TABLISTSYNC_CONTENT_LIMITS = Object.freeze( { tabs: 5000, icons: 5000, iconBytes: 10 * 1024 * 1024 } );

const FYS_ICON_DATA = /^data:image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon|bmp);base64,[A-Za-z0-9+/=]+$/i;

/**
 * Collects icons once per data URL; key = host, "host#2" for a second, different icon of the same host.
 */
function fysIconRegistry() {
	const icons = {};
	const keyByData = new Map();
	return {
		icons,
		add( url, data ) {
			if ( ! data || ! FYS_ICON_DATA.test( data ) ) {
				return null;
			}
			let key = keyByData.get( data ) || null;
			if ( key ) {
				return key;
			}
			let host;
			try {
				host = new URL( url ).hostname || 'icon';
			} catch ( e ) {
				host = 'icon';
			}
			key = host;
			for ( let n = 2; icons[ key ]; n++ ) {
				key = `${ host }#${ n }`;
			}
			icons[ key ] = data;
			keyByData.set( data, key );
			return key;
		},
	};
}

/**
 * Convert collected bookmark nodes into the file structure.
 *
 * Input node: folder { folder: true, title, id, children: [] } or bookmark { url, title, id, icon }.
 */
function fysBuildBookmarkNodes( nodes, registry ) {
	const out = [];
	for ( const node of nodes || [] ) {
		if ( node.folder ) {
			out.push( { ordner: node.title || '', id: node.id ? String( node.id ) : null, eintraege: fysBuildBookmarkNodes( node.children, registry ) } );
		} else if ( node.url ) {
			out.push( { url: node.url, titel: node.title || node.url, icon: registry.add( node.url, node.icon ), id: node.id ? String( node.id ) : null } );
		}
	}
	return out;
}

/**
 * Build the plain document from collected tabs (and bookmarks).
 *
 * @param {{name: string, id: string, browser: string, system: string}} device Device.
 * @param {Array<{url: string, title: string, pinned: boolean, win?: number, ws: string|null, icon: string|null}>} tabs Tabs in window order.
 * @param {Object<string, string>} workspaceNames Names by workspace id.
 * @param {Date} [now] Time.
 * @param {{kinds?: string[], bookmarks?: Array|null}} [extra] What is transferred; bookmark tree (top-level folders).
 * @return {object} Document (plain, unencrypted).
 */
export function fysBuildDeviceDoc( device, tabs, workspaceNames, now = new Date(), extra = {} ) {
	const kinds = ( extra.kinds || [ 'tabs', ...( extra.bookmarks ? [ 'lesezeichen' ] : [] ) ] ).filter( ( k ) => FYS_TABLISTSYNC_KINDS.includes( k ) );
	const workspaces = new Map();
	const registry = fysIconRegistry();

	for ( const tab of kinds.includes( 'tabs' ) ? tabs : [] ) {
		const iconKey = registry.add( tab.url, tab.icon );
		const win = Number.isInteger( tab.win ) && tab.win > 0 ? tab.win : 1;
		const wsKey = `${ win }|${ tab.ws || '' }`;
		if ( ! workspaces.has( wsKey ) ) {
			workspaces.set( wsKey, { fenster: win, id: tab.ws || null, name: ( tab.ws && workspaceNames[ tab.ws ] ) || null, tabs: [] } );
		}
		workspaces.get( wsKey ).tabs.push( { url: tab.url, titel: tab.title || tab.url, angeheftet: Boolean( tab.pinned ), icon: iconKey } );
	}

	const doc = {
		geraet: { name: device.name, id: device.id, browser: device.browser, system: device.system },
		format: FYS_TABLISTSYNC_FORMAT,
		aktualisiert: now.toISOString().replace( /\.\d{3}Z$/, 'Z' ),
		verschluesselt: false,
		inhalt: kinds,
		arbeitsbereiche: [ ...workspaces.values() ],
	};
	if ( kinds.includes( 'lesezeichen' ) ) {
		doc.lesezeichen = fysBuildBookmarkNodes( extra.bookmarks || [], registry ).filter( ( n ) => n.ordner !== undefined );
	}
	doc.icons = registry.icons;
	return doc;
}

/** Fingerprint of the content (without timestamp) to skip unchanged uploads. */
export async function fysContentHash( doc ) {
	const text = JSON.stringify( [ doc.geraet, doc.inhalt || null, doc.arbeitsbereiche, doc.lesezeichen || null, doc.icons ] );
	const digest = await crypto.subtle.digest( 'SHA-256', new TextEncoder().encode( text ) );
	return [ ...new Uint8Array( digest ) ].map( ( b ) => b.toString( 16 ).padStart( 2, '0' ) ).join( '' );
}

/**
 * Serialise (optionally encrypted) for upload.
 *
 * @param {object} doc Plain document.
 * @param {{rawKey: string, salt: string}|null} enc Encryption key, null = plain.
 * @return {Promise<string>} JSON text.
 */
export async function fysSerializeDeviceDoc( doc, enc ) {
	if ( ! enc ) {
		return JSON.stringify( doc, null, 2 ) + '\n';
	}
	const secret = { arbeitsbereiche: doc.arbeitsbereiche };
	if ( doc.lesezeichen ) {
		secret.lesezeichen = doc.lesezeichen;
	}
	secret.icons = doc.icons;
	const out = {
		geraet: doc.geraet,
		format: doc.format,
		aktualisiert: doc.aktualisiert,
		verschluesselt: true,
	};
	if ( doc.inhalt ) {
		out.inhalt = doc.inhalt;
	}
	out.daten = await fysEncrypt( secret, enc.rawKey, enc.salt );
	return JSON.stringify( out, null, 2 ) + '\n';
}

function fysInvalid( msg ) {
	return Object.assign( new Error( msg ), { fysCode: 'invalid_file' } );
}

/** Read the unencrypted head of a device file (works without passphrase). */
export function fysParseDeviceHead( text ) {
	let doc;
	try {
		doc = JSON.parse( text );
	} catch ( e ) {
		throw fysInvalid( 'Not JSON.' );
	}
	if ( ! doc || doc.format !== FYS_TABLISTSYNC_FORMAT || ! doc.geraet || ! doc.geraet.id ) {
		throw fysInvalid( 'Unknown format.' );
	}
	return doc;
}

/** "inhalt" of a remote file; files of 1.x carry none and transfer tabs only. */
export function fysParseKinds( inhalt ) {
	if ( ! Array.isArray( inhalt ) ) {
		return [ 'tabs' ];
	}
	return FYS_TABLISTSYNC_KINDS.filter( ( k ) => inhalt.includes( k ) );
}

/**
 * Validate a remote bookmark tree: known keys only, bounded depth, count and lengths.
 *
 * @param {*}      nodes   Remote nodes.
 * @param {Object} icons   Sanitised icons.
 * @param {number} depth   Current depth.
 * @param {{n: number}} budget Remaining entries.
 * @return {Array} Clean nodes.
 */
function fysSanitizeBookmarkNodes( nodes, icons, depth, budget ) {
	const out = [];
	if ( ! Array.isArray( nodes ) || depth > FYS_TABLISTSYNC_BOOKMARK_LIMITS.depth ) {
		return out;
	}
	for ( const node of nodes ) {
		if ( budget.n <= 0 ) {
			break;
		}
		if ( ! node || typeof node !== 'object' ) {
			continue;
		}
		if ( typeof node.ordner === 'string' || Array.isArray( node.eintraege ) ) {
			budget.n--;
			out.push( {
				ordner: String( node.ordner || '' ).slice( 0, 200 ),
				id: node.id ? String( node.id ).slice( 0, 64 ) : null,
				eintraege: fysSanitizeBookmarkNodes( node.eintraege, icons, depth + 1, budget ),
			} );
		} else if ( typeof node.url === 'string' ) {
			budget.n--;
			out.push( {
				url: node.url.slice( 0, 8000 ),
				titel: String( node.titel || node.url ).slice( 0, 500 ),
				icon: node.icon && icons[ node.icon ] ? String( node.icon ) : null,
				id: node.id ? String( node.id ).slice( 0, 64 ) : null,
			} );
		}
	}
	return out;
}

/**
 * Remote icons: raster data URLs only, bounded in number and total size.
 *
 * @param {*} raw Icons of a remote file.
 * @return {Object<string, string>}
 */
export function fysSanitizeIcons( raw ) {
	const icons = {};
	let count = 0;
	let bytes = 0;
	for ( const [ key, value ] of Object.entries( raw && typeof raw === 'object' ? raw : {} ) ) {
		if ( typeof value !== 'string' || value.length >= 200000 || ! FYS_ICON_DATA.test( value ) ) {
			continue;
		}
		if ( count >= FYS_TABLISTSYNC_CONTENT_LIMITS.icons || bytes + value.length > FYS_TABLISTSYNC_CONTENT_LIMITS.iconBytes ) {
			break;
		}
		icons[ String( key ).slice( 0, 200 ) ] = value;
		count++;
		bytes += value.length;
	}
	return icons;
}

/**
 * Validate and normalise the content (never trust remote data).
 *
 * @param {object} content { arbeitsbereiche, lesezeichen?, icons }.
 * @return {{arbeitsbereiche: Array, lesezeichen: Array|null, icons: Object}}
 */
export function fysSanitizeContent( content ) {
	const icons = fysSanitizeIcons( content && content.icons );
	const arbeitsbereiche = [];
	let tabBudget = FYS_TABLISTSYNC_CONTENT_LIMITS.tabs;
	for ( const ws of Array.isArray( content && content.arbeitsbereiche ) ? content.arbeitsbereiche : [] ) {
		const tabs = [];
		for ( const t of Array.isArray( ws && ws.tabs ) ? ws.tabs : [] ) {
			if ( tabBudget <= 0 ) {
				break;
			}
			if ( ! t || typeof t.url !== 'string' ) {
				continue;
			}
			tabBudget--;
			tabs.push( {
				url: t.url.slice( 0, 8000 ),
				titel: String( t.titel || t.url ).slice( 0, 500 ),
				angeheftet: Boolean( t.angeheftet ),
				icon: t.icon && icons[ t.icon ] ? String( t.icon ) : null,
			} );
		}
		if ( tabs.length ) {
			arbeitsbereiche.push( {
				fenster: Number.isInteger( ws.fenster ) && ws.fenster > 0 ? ws.fenster : 1,
				id: ws.id ? String( ws.id ).slice( 0, 64 ) : null,
				name: ws.name ? String( ws.name ).slice( 0, 100 ) : null,
				tabs,
			} );
		}
	}
	const lesezeichen = Array.isArray( content && content.lesezeichen )
		? fysSanitizeBookmarkNodes( content.lesezeichen, icons, 1, { n: FYS_TABLISTSYNC_BOOKMARK_LIMITS.entries } ).filter( ( n ) => n.eintraege )
		: null;
	return { arbeitsbereiche, lesezeichen, icons };
}

/**
 * Parse a remote device file completely.
 *
 * @param {string}   text      File content.
 * @param {Function} keyForSalt async ( salt ) => rawKey|null (null = no passphrase configured).
 * @param {{requireEncrypted?: boolean}} [opts] requireEncrypted: unencrypted files get status "unencrypted" without content.
 * @return {Promise<{head: object, status: string, content: object|null}>} status: ok | locked | decrypt_failed | unencrypted
 */
export async function fysParseDeviceFile( text, keyForSalt, opts = {} ) {
	const doc = fysParseDeviceHead( text );
	const head = {
		name: String( doc.geraet.name || '' ).slice( 0, 80 ) || doc.geraet.id.slice( 0, 8 ),
		id: String( doc.geraet.id ),
		browser: String( doc.geraet.browser || '' ).slice( 0, 40 ),
		system: String( doc.geraet.system || '' ).slice( 0, 40 ),
		aktualisiert: Date.parse( doc.aktualisiert ) || 0,
		verschluesselt: Boolean( doc.verschluesselt ),
		inhalt: fysParseKinds( doc.inhalt ),
	};
	if ( ! doc.verschluesselt ) {
		// With encryption switched on, only files of devices that know the passphrase are trusted.
		if ( opts.requireEncrypted ) {
			return { head, status: 'unencrypted', content: null };
		}
		return { head, status: 'ok', content: fysSanitizeContent( doc ) };
	}
	const env = doc.daten;
	const params = fysCheckEnvelope( env );
	if ( ! params ) {
		throw fysInvalid( 'Missing or invalid encrypted data.' );
	}
	const rawKey = await keyForSalt( params.salt, params.iterations );
	if ( ! rawKey ) {
		return { head, status: 'locked', content: null };
	}
	try {
		return { head, status: 'ok', content: fysSanitizeContent( await fysDecrypt( env, rawKey ) ) };
	} catch ( e ) {
		if ( e.fysCode === 'decrypt_failed' ) {
			return { head, status: 'decrypt_failed', content: null };
		}
		throw e;
	}
}

/** Number of bookmarks (not folders) in a tree of the file structure. */
export function fysCountBookmarks( nodes ) {
	let n = 0;
	for ( const node of nodes || [] ) {
		n += node.eintraege ? fysCountBookmarks( node.eintraege ) : 1;
	}
	return n;
}
