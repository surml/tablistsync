/**
 * Settings and local state (storage.local).
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysTablistsyncApi as api } from './browser.js';

export const FYS_TABLISTSYNC_KEYS = Object.freeze( {
	settings: 'fys_tablistsync_settings',
	connection: 'fys_tablistsync_connection',
	deviceId: 'fys_tablistsync_device_id',
	cache: 'fys_tablistsync_cache',
	uploadState: 'fys_tablistsync_upload_state',
	keys: 'fys_tablistsync_derived_keys',
	salt: 'fys_tablistsync_salt',
	workspaceNames: 'fys_tablistsync_workspace_names',
	lastWindow: 'fys_tablistsync_last_window',
	popupState: 'fys_tablistsync_popup_state',
	bookmarks: 'fys_tablistsync_bookmarks',
	bookmarksDirty: 'fys_tablistsync_bookmarks_dirty',
	historyCache: 'fys_tablistsync_history_cache',
	importTarget: 'fys_tablistsync_import_target',
	historyUploadState: 'fys_tablistsync_history_upload_state',
	sessionPassphrase: 'fys_tablistsync_session_passphrase',
} );

/** Hosts that may be reached without HTTPS (own computer only, for testing). */
export const FYS_TABLISTSYNC_LOCAL_HOSTS = Object.freeze( [ 'localhost', '127.0.0.1' ] );

export const FYS_TABLISTSYNC_DEFAULTS = Object.freeze( {
	deviceName: '',
	intervalMinutes: 5,
	remoteFolder: 'tab-list-sync',
	encrypt: false,
	passphrase: '',
	rememberPassphrase: true,
	appearance: 'auto',
	inactiveDays: 7,
	heartbeatHours: 6,
	syncTabs: true,
	syncBookmarks: true,
	syncHistory: false,
	historyDays: 7,
	historyMax: 500,
} );

export async function fysGetLocal( key, fallback = null ) {
	const result = await api.storage.local.get( key );
	return result[ key ] === undefined ? fallback : result[ key ];
}

export async function fysSetLocal( key, value ) {
	await api.storage.local.set( { [ key ]: value } );
}

export async function fysRemoveLocal( keys ) {
	await api.storage.local.remove( keys );
}

/** storage.session (cleared when the browser closes); null if the browser has none. */
export function fysSessionArea() {
	return ( api.storage && api.storage.session ) || null;
}

async function fysSessionPassphrase() {
	const area = fysSessionArea();
	if ( ! area ) {
		return '';
	}
	const result = await area.get( FYS_TABLISTSYNC_KEYS.sessionPassphrase );
	return result[ FYS_TABLISTSYNC_KEYS.sessionPassphrase ] || '';
}

/**
 * Settings. If the passphrase is only kept until the browser closes, it comes from storage.session.
 */
export async function fysGetSettings() {
	const settings = { ...FYS_TABLISTSYNC_DEFAULTS, ...( await fysGetLocal( FYS_TABLISTSYNC_KEYS.settings, {} ) ) };
	if ( settings.rememberPassphrase === false ) {
		settings.passphrase = await fysSessionPassphrase();
	}
	return settings;
}

export async function fysSaveSettings( partial ) {
	const next = { ...( await fysGetSettings() ), ...partial };
	next.rememberPassphrase = next.rememberPassphrase !== false || ! fysSessionArea();
	next.passphrase = String( next.passphrase || '' );
	next.intervalMinutes = Math.max( 1, Math.min( 120, parseInt( next.intervalMinutes, 10 ) || 5 ) );
	next.appearance = [ 'auto', 'light', 'dark' ].includes( next.appearance ) ? next.appearance : 'auto';
	next.syncTabs = next.syncTabs !== false;
	next.syncBookmarks = next.syncBookmarks !== false;
	next.syncHistory = next.syncHistory !== false;
	next.historyDays = Math.max( 1, Math.min( 90, parseInt( next.historyDays, 10 ) || 7 ) );
	next.historyMax = Math.max( 1, Math.min( 5000, parseInt( next.historyMax, 10 ) || 500 ) );
	next.deviceName = String( next.deviceName || '' ).trim().slice( 0, 80 );
	next.remoteFolder = String( next.remoteFolder || '' ).trim().replace( /[^A-Za-z0-9._-]+/g, '-' ).replace( /^-+|-+$/g, '' ) || 'tab-list-sync';
	const session = fysSessionArea();
	if ( next.rememberPassphrase ) {
		if ( session ) {
			await session.remove( FYS_TABLISTSYNC_KEYS.sessionPassphrase );
		}
		await fysSetLocal( FYS_TABLISTSYNC_KEYS.settings, next );
	} else {
		// Keep the passphrase (and the keys derived from it) out of the profile on disk.
		await session.set( { [ FYS_TABLISTSYNC_KEYS.sessionPassphrase ]: next.passphrase } );
		await fysSetLocal( FYS_TABLISTSYNC_KEYS.settings, { ...next, passphrase: '' } );
		await fysRemoveLocal( FYS_TABLISTSYNC_KEYS.keys );
	}
	return next;
}

/**
 * Where derived keys are cached: storage.local, or storage.session if the passphrase is not remembered.
 *
 * @param {object} settings Settings.
 * @return {object} Storage area.
 */
export function fysKeyArea( settings ) {
	return settings.rememberPassphrase === false && fysSessionArea() ? fysSessionArea() : api.storage.local;
}

/**
 * May the extension talk to this server? Only HTTPS – plain HTTP only for the own computer (tests).
 *
 * @param {string} url Address.
 * @return {boolean}
 */
export function fysIsAllowedServerUrl( url ) {
	let u;
	try {
		u = new URL( String( url || '' ).trim() );
	} catch ( e ) {
		return false;
	}
	if ( u.username || u.password ) {
		return false;
	}
	if ( u.protocol === 'https:' ) {
		return true;
	}
	return u.protocol === 'http:' && FYS_TABLISTSYNC_LOCAL_HOSTS.includes( u.hostname );
}

/**
 * Connection data: { type: 'nextcloud'|'webdav', server, webdavUrl, username, password }.
 *
 * @return {Promise<object|null>}
 */
export async function fysGetConnection() {
	return fysGetLocal( FYS_TABLISTSYNC_KEYS.connection, null );
}

export async function fysGetDeviceId() {
	let id = await fysGetLocal( FYS_TABLISTSYNC_KEYS.deviceId );
	if ( ! id ) {
		id = crypto.randomUUID();
		await fysSetLocal( FYS_TABLISTSYNC_KEYS.deviceId, id );
	}
	return id;
}

export async function fysDeviceName( settings ) {
	if ( settings.deviceName ) {
		return settings.deviceName;
	}
	return `${ await api.fysBrowserName() } – ${ await api.fysSystemName() }`;
}

/** "https://cloud.example.com/*" for chrome.permissions. */
export function fysOriginPattern( url ) {
	try {
		const u = new URL( url );
		return `${ u.protocol }//${ u.host }/*`;
	} catch ( e ) {
		return null;
	}
}
