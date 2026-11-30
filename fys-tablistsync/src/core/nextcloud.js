/**
 * Nextcloud Login Flow v2: the user approves access in the browser,
 * Nextcloud creates an app password and hands it to the extension.
 *
 * https://docs.nextcloud.com/server/latest/developer_manual/client_apis/LoginFlow/index.html
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysIsAllowedServerUrl } from './settings.js';

/**
 * Normalise user input to the Nextcloud base URL.
 * Accepts "cloud.example.com", "https://cloud.example.com/nextcloud/" or a full WebDAV URL.
 *
 * @param {string} input User input.
 * @return {string|null} Base URL without trailing slash.
 */
export function fysNextcloudBase( input ) {
	let raw = String( input || '' ).trim();
	if ( ! raw ) {
		return null;
	}
	if ( ! /^https?:\/\//i.test( raw ) ) {
		raw = 'https://' + raw;
	}
	let url;
	try {
		url = new URL( raw );
	} catch ( e ) {
		return null;
	}
	let path = url.pathname;
	const cut = path.search( /\/(remote\.php|index\.php|apps|ocs|login|s)\b/i );
	if ( cut >= 0 ) {
		path = path.slice( 0, cut );
	}
	return `${ url.protocol }//${ url.host }${ path.replace( /\/+$/, '' ) }`;
}

export function fysNextcloudWebdavUrl( base, loginName ) {
	return `${ base.replace( /\/+$/, '' ) }/remote.php/dav/files/${ encodeURIComponent( loginName ) }/`;
}

function fysError( code, message ) {
	return Object.assign( new Error( message ), { fysCode: code } );
}

/**
 * Check that the URL is a Nextcloud.
 *
 * @return {Promise<{version: string, productname: string}>}
 */
export async function fysNextcloudStatus( base, fetchImpl = fetch ) {
	let res;
	try {
		res = await fetchImpl( `${ base }/status.php`, { cache: 'no-store', credentials: 'omit' } );
	} catch ( e ) {
		throw fysError( 'network_error', e.message );
	}
	if ( ! res.ok ) {
		throw fysError( 'not_nextcloud', `status.php → HTTP ${ res.status }` );
	}
	const data = await res.json().catch( () => null );
	if ( ! data || ! data.installed ) {
		throw fysError( 'not_nextcloud', 'No Nextcloud status.' );
	}
	if ( data.maintenance ) {
		throw fysError( 'maintenance', 'Nextcloud is in maintenance mode.' );
	}
	return data;
}

/**
 * Start the login flow.
 *
 * @return {Promise<{loginUrl: string, endpoint: string, token: string}>}
 */
export async function fysNextcloudStartLogin( base, fetchImpl = fetch ) {
	let res;
	try {
		res = await fetchImpl( `${ base }/index.php/login/v2`, { method: 'POST', cache: 'no-store', credentials: 'omit' } );
	} catch ( e ) {
		throw fysError( 'network_error', e.message );
	}
	if ( ! res.ok ) {
		throw fysError( 'login_failed', `login/v2 → HTTP ${ res.status }` );
	}
	const data = await res.json().catch( () => null );
	const flow = { loginUrl: data && data.login, endpoint: data && data.poll && data.poll.endpoint, token: data && data.poll && data.poll.token };
	// Only follow addresses of the server the user entered, and only via HTTPS.
	if ( ! fysNextcloudSameServer( base, flow.loginUrl ) || ! fysNextcloudSameServer( base, flow.endpoint ) || typeof flow.token !== 'string' || ! flow.token ) {
		throw fysError( 'login_mismatch', 'Login flow points to another server.' );
	}
	return flow;
}

/**
 * Does an address from the server's answer belong to the same server (same host, allowed scheme)?
 *
 * @param {string} base Base URL the user entered.
 * @param {string} url  Address from the answer.
 * @return {boolean}
 */
export function fysNextcloudSameServer( base, url ) {
	if ( typeof url !== 'string' || ! fysIsAllowedServerUrl( url ) ) {
		return false;
	}
	try {
		return new URL( url ).host.toLowerCase() === new URL( base ).host.toLowerCase();
	} catch ( e ) {
		return false;
	}
}

/**
 * Poll until the user granted access (or the 20 min token expired / aborted).
 *
 * @param {{endpoint: string, token: string}} flow   Flow from fysNextcloudStartLogin().
 * @param {{signal?: AbortSignal, intervalMs?: number, timeoutMs?: number, fetchImpl?: Function}} opts Options.
 * @return {Promise<{server: string, loginName: string, appPassword: string}>}
 */
export async function fysNextcloudPollLogin( flow, opts = {} ) {
	const fetchImpl = opts.fetchImpl || fetch;
	const interval = opts.intervalMs || 2000;
	const deadline = Date.now() + ( opts.timeoutMs || 20 * 60 * 1000 );
	while ( Date.now() < deadline ) {
		if ( opts.signal && opts.signal.aborted ) {
			throw fysError( 'aborted', 'Login aborted.' );
		}
		try {
			const res = await fetchImpl( flow.endpoint, {
				method: 'POST',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
				body: 'token=' + encodeURIComponent( flow.token ),
				cache: 'no-store',
				credentials: 'omit',
			} );
			if ( res.ok ) {
				const data = await res.json();
				if ( data && data.loginName && data.appPassword ) {
					return data;
				}
			}
			// 404 = not yet granted → keep polling
		} catch ( e ) {
			// transient network error → keep polling
		}
		await new Promise( ( resolve ) => setTimeout( resolve, interval ) );
	}
	throw fysError( 'login_timeout', 'Login not completed in time.' );
}

/** Revoke the app password on the server (logout). */
export async function fysNextcloudRevoke( base, username, appPassword, fetchImpl = fetch ) {
	let bin = '';
	new TextEncoder().encode( `${ username }:${ appPassword }` ).forEach( ( b ) => {
		bin += String.fromCharCode( b );
	} );
	const auth = 'Basic ' + btoa( bin );
	const res = await fetchImpl( `${ base }/ocs/v2.php/core/apppassword`, {
		method: 'DELETE',
		headers: { Authorization: auth, 'OCS-APIREQUEST': 'true' },
		cache: 'no-store',
		credentials: 'omit',
	} );
	return res.ok;
}
