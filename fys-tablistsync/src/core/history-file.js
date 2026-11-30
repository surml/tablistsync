/**
 * History file: build, serialise and parse "fys-tablistsync-verlauf/1".
 *
 * Stored separately from the device file (folder "<remote folder>/verlauf/<device id>.json"),
 * so tabs and bookmarks never wait for the (larger, often changing) history.
 *
 * Key order: geraet → format → aktualisiert → verschluesselt → verlauf [ { url, titel, zeit, icon } ] → icons
 * One entry per address (last visit), newest first. Encrypted: verlauf + icons are replaced by "daten".
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysCheckEnvelope, fysDecrypt, fysEncrypt } from './crypto.js';
import { fysSanitizeIcons } from './device-file.js';

export const FYS_TABLISTSYNC_HISTORY_FORMAT = 'fys-tablistsync-verlauf/1';

/** Upper bound for remote files, independent of the own settings. */
export const FYS_TABLISTSYNC_HISTORY_MAX = 5000;

const FYS_ICON_DATA = /^data:image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon|bmp);base64,[A-Za-z0-9+/=]+$/i;

function fysIso( ms ) {
	return new Date( ms ).toISOString().replace( /\.\d{3}Z$/, 'Z' );
}

/**
 * Build the plain history document.
 *
 * @param {{name: string, id: string, browser: string, system: string}} device Device.
 * @param {Array<{url: string, title: string, lastVisitTime: number, icon: string|null}>} items Newest first.
 * @param {Date} [now] Time.
 * @return {object} Document.
 */
export function fysBuildHistoryDoc( device, items, now = new Date() ) {
	const icons = {};
	const keyByData = new Map();
	const verlauf = [];
	for ( const item of items ) {
		let iconKey = null;
		if ( item.icon && FYS_ICON_DATA.test( item.icon ) ) {
			iconKey = keyByData.get( item.icon ) || null;
			if ( ! iconKey ) {
				let host;
				try {
					host = new URL( item.url ).hostname || 'icon';
				} catch ( e ) {
					host = 'icon';
				}
				iconKey = host;
				for ( let n = 2; icons[ iconKey ]; n++ ) {
					iconKey = `${ host }#${ n }`;
				}
				icons[ iconKey ] = item.icon;
				keyByData.set( item.icon, iconKey );
			}
		}
		verlauf.push( { url: item.url, titel: item.title || item.url, zeit: fysIso( item.lastVisitTime || 0 ), icon: iconKey } );
	}
	return {
		geraet: { name: device.name, id: device.id, browser: device.browser, system: device.system },
		format: FYS_TABLISTSYNC_HISTORY_FORMAT,
		aktualisiert: fysIso( now.getTime() ),
		verschluesselt: false,
		verlauf,
		icons,
	};
}

/** Fingerprint without timestamp. */
export async function fysHistoryHash( doc ) {
	const text = JSON.stringify( [ doc.geraet, doc.verlauf, doc.icons ] );
	const digest = await crypto.subtle.digest( 'SHA-256', new TextEncoder().encode( text ) );
	return [ ...new Uint8Array( digest ) ].map( ( b ) => b.toString( 16 ).padStart( 2, '0' ) ).join( '' );
}

/**
 * Serialise (optionally encrypted).
 *
 * @param {object} doc Plain document.
 * @param {{rawKey: string, salt: string}|null} enc Key, null = plain.
 */
export async function fysSerializeHistoryDoc( doc, enc ) {
	if ( ! enc ) {
		return JSON.stringify( doc, null, 2 ) + '\n';
	}
	return JSON.stringify(
		{
			geraet: doc.geraet,
			format: doc.format,
			aktualisiert: doc.aktualisiert,
			verschluesselt: true,
			daten: await fysEncrypt( { verlauf: doc.verlauf, icons: doc.icons }, enc.rawKey, enc.salt ),
		},
		null,
		2
	) + '\n';
}

function fysInvalid( msg ) {
	return Object.assign( new Error( msg ), { fysCode: 'invalid_file' } );
}

/** Validate and normalise remote history content. */
export function fysSanitizeHistory( content ) {
	const icons = fysSanitizeIcons( content && content.icons );
	const verlauf = [];
	for ( const e of Array.isArray( content && content.verlauf ) ? content.verlauf : [] ) {
		if ( verlauf.length >= FYS_TABLISTSYNC_HISTORY_MAX ) {
			break;
		}
		if ( ! e || typeof e.url !== 'string' ) {
			continue;
		}
		const zeit = Date.parse( e.zeit );
		verlauf.push( {
			url: e.url.slice( 0, 8000 ),
			titel: String( e.titel || e.url ).slice( 0, 500 ),
			zeit: Number.isFinite( zeit ) ? zeit : 0,
			icon: e.icon && icons[ e.icon ] ? String( e.icon ) : null,
		} );
	}
	verlauf.sort( ( a, b ) => b.zeit - a.zeit );
	return { verlauf, icons };
}

/**
 * Parse a remote history file.
 *
 * @param {string}   text       File content.
 * @param {Function} keyForSalt async ( salt, iterations ) => rawKey|null.
 * @param {{requireEncrypted?: boolean}} [opts] requireEncrypted: unencrypted files get status "unencrypted" without content.
 * @return {Promise<{head: object, status: string, content: object|null}>} status: ok | locked | decrypt_failed | unencrypted
 */
export async function fysParseHistoryFile( text, keyForSalt, opts = {} ) {
	let doc;
	try {
		doc = JSON.parse( text );
	} catch ( e ) {
		throw fysInvalid( 'Not JSON.' );
	}
	if ( ! doc || doc.format !== FYS_TABLISTSYNC_HISTORY_FORMAT || ! doc.geraet || ! doc.geraet.id ) {
		throw fysInvalid( 'Unknown format.' );
	}
	const head = {
		name: String( doc.geraet.name || '' ).slice( 0, 80 ) || String( doc.geraet.id ).slice( 0, 8 ),
		id: String( doc.geraet.id ),
		browser: String( doc.geraet.browser || '' ).slice( 0, 40 ),
		system: String( doc.geraet.system || '' ).slice( 0, 40 ),
		aktualisiert: Date.parse( doc.aktualisiert ) || 0,
		verschluesselt: Boolean( doc.verschluesselt ),
	};
	if ( ! doc.verschluesselt ) {
		// With encryption switched on, only files of devices that know the passphrase are trusted.
		if ( opts.requireEncrypted ) {
			return { head, status: 'unencrypted', content: null };
		}
		return { head, status: 'ok', content: fysSanitizeHistory( doc ) };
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
		return { head, status: 'ok', content: fysSanitizeHistory( await fysDecrypt( env, rawKey ) ) };
	} catch ( e ) {
		if ( e.fysCode === 'decrypt_failed' ) {
			return { head, status: 'decrypt_failed', content: null };
		}
		throw e;
	}
}
