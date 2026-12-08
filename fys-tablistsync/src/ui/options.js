/**
 * Options page: Nextcloud login (Login Flow v2) or plain WebDAV, device, encryption, workspace names.
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysTablistsyncApi as api } from '../core/browser.js';
import { fysTablistsyncHooks as hooks } from '../core/hooks.js';
import { FysTablistsyncWebdav } from '../core/webdav.js';
import {
	fysNextcloudBase,
	fysNextcloudPollLogin,
	fysNextcloudRevoke,
	fysNextcloudStartLogin,
	fysNextcloudStatus,
	fysNextcloudWebdavUrl,
} from '../core/nextcloud.js';
import {
	fysDeviceName,
	fysGetConnection,
	fysGetDeviceId,
	fysGetLocal,
	fysGetSettings,
	fysIsAllowedServerUrl,
	fysOriginPattern,
	fysSaveSettings,
	fysSetLocal,
	FYS_TABLISTSYNC_KEYS as KEYS,
} from '../core/settings.js';
import { fysApplyI18n, fysApplyTheme, fysEl, fysErrorText, fysFormatTime, fysSend, fysT } from './common.js';

const $ = ( id ) => document.getElementById( 'fys-tablistsync-' + id );
const $msg = $( 'message' );
const $settings = $( 'settings-form' );

let fysLogin = null; // { abort: AbortController, tabId, loginUrl }

function fysMessage( text, type = 'ok' ) {
	$msg.className = `fys-tablistsync-message is-${ type }`;
	$msg.textContent = text;
	if ( text ) {
		$msg.scrollIntoView( { block: 'nearest', behavior: 'smooth' } );
	}
}

/* ------------------------------------------------------------------ */
/* Connection                                                          */
/* ------------------------------------------------------------------ */

async function fysShowConnection() {
	const conn = await fysGetConnection();
	$( 'connected' ).hidden = ! conn;
	$( 'login' ).hidden = Boolean( conn );
	if ( conn ) {
		const host = new URL( conn.webdavUrl ).host;
		$( 'connected-text' ).textContent = fysT( conn.type === 'nextcloud' ? 'optConnectedNc' : 'optConnectedDav', [ host, conn.username ] );
	}
}

async function fysSaveConnection( conn ) {
	await fysSetLocal( KEYS.connection, conn );
	await fysShowConnection();
	fysMessage( fysT( 'optConnectedMsg' ) );
	fysSend( 'fys_tablistsync_connected' )
		.then( fysShowStatus )
		.catch( ( err ) => fysMessage( fysErrorText( err ), 'error' ) );
}

function fysLoginUi( state ) {
	$( 'nc-form' ).hidden = state !== 'form';
	$( 'waiting' ).hidden = state !== 'waiting';
	$( 'grant' ).hidden = state !== 'grant';
}

$( 'nc-form' ).addEventListener( 'submit', async ( e ) => {
	e.preventDefault();
	const base = fysNextcloudBase( e.target.elements.url.value );
	if ( ! base ) {
		fysMessage( fysT( 'err_bad_url' ), 'error' );
		return;
	}
	if ( ! fysIsAllowedServerUrl( base ) ) {
		fysMessage( fysT( 'err_insecure_url' ), 'error' );
		return;
	}
	// Permission request must be the first await (user gesture).
	const granted = await api.permissions.request( { origins: [ fysOriginPattern( base ) ] } ).catch( () => false );
	if ( ! granted ) {
		fysMessage( fysT( 'err_server_permission' ), 'error' );
		return;
	}
	try {
		fysMessage( fysT( 'optNcChecking' ), 'info' );
		await fysNextcloudStatus( base );
		const flow = await fysNextcloudStartLogin( base );
		const tab = await api.tabs.create( { url: flow.loginUrl, active: true } );
		fysLogin = { abort: new AbortController(), tabId: tab.id, loginUrl: flow.loginUrl };
		fysLoginUi( 'waiting' );
		fysMessage( '' );

		const result = await fysNextcloudPollLogin( flow, { signal: fysLogin.abort.signal } );
		api.tabs.remove( fysLogin.tabId ).catch( () => {} );
		fysLogin = null;

		let server = fysNextcloudBase( result.server ) || base;
		if ( ! fysIsAllowedServerUrl( server ) ) {
			server = base; // never fall back to plain HTTP
		}
		const conn = {
			type: 'nextcloud',
			server,
			webdavUrl: fysNextcloudWebdavUrl( server, result.loginName ),
			username: result.loginName,
			password: result.appPassword,
		};
		const pattern = fysOriginPattern( server );
		if ( await api.permissions.contains( { origins: [ pattern ] } ) ) {
			fysLoginUi( 'form' );
			await fysSaveConnection( conn );
		} else {
			// Nextcloud reports a different address than entered → needs one more click (user gesture).
			$( 'grant-text' ).textContent = fysT( 'optGrantText', [ new URL( server ).host ] );
			fysLoginUi( 'grant' );
			$( 'grant-btn' ).onclick = async () => {
				if ( await api.permissions.request( { origins: [ pattern ] } ).catch( () => false ) ) {
					fysLoginUi( 'form' );
					await fysSaveConnection( conn );
				}
			};
		}
	} catch ( err ) {
		fysLoginUi( 'form' );
		if ( fysLogin ) {
			api.tabs.remove( fysLogin.tabId ).catch( () => {} );
			fysLogin = null;
		}
		if ( err.fysCode !== 'aborted' ) {
			fysMessage( fysErrorText( err ), 'error' );
		}
	}
} );

$( 'reopen' ).addEventListener( 'click', async () => {
	if ( fysLogin ) {
		const tab = await api.tabs.create( { url: fysLogin.loginUrl, active: true } );
		fysLogin.tabId = tab.id;
	}
} );

$( 'cancel' ).addEventListener( 'click', () => {
	if ( fysLogin ) {
		fysLogin.abort.abort();
	}
	fysLoginUi( 'form' );
} );

$( 'dav-form' ).addEventListener( 'submit', async ( e ) => {
	e.preventDefault();
	const f = e.target.elements;
	const conn = { type: 'webdav', server: f.url.value.trim(), webdavUrl: f.url.value.trim(), username: f.user.value.trim(), password: f.password.value };
	const pattern = fysOriginPattern( conn.webdavUrl );
	if ( ! pattern ) {
		fysMessage( fysT( 'err_bad_url' ), 'error' );
		return;
	}
	if ( ! fysIsAllowedServerUrl( conn.webdavUrl ) ) {
		fysMessage( fysT( 'err_insecure_url' ), 'error' );
		return;
	}
	if ( ! ( await api.permissions.request( { origins: [ pattern ] } ).catch( () => false ) ) ) {
		fysMessage( fysT( 'err_server_permission' ), 'error' );
		return;
	}
	try {
		fysMessage( fysT( 'optTesting' ), 'info' );
		await new FysTablistsyncWebdav( conn ).test();
		e.target.reset();
		await fysSaveConnection( conn );
	} catch ( err ) {
		fysMessage( fysErrorText( err ), 'error' );
	}
} );

$( 'test' ).addEventListener( 'click', async () => {
	fysMessage( fysT( 'optTesting' ), 'info' );
	try {
		await fysSend( 'fys_tablistsync_test' );
		fysMessage( fysT( 'optTestOk' ) );
	} catch ( err ) {
		fysMessage( fysErrorText( err ), 'error' );
	}
} );

$( 'logout' ).addEventListener( 'click', async () => {
	const conn = await fysGetConnection();
	try {
		await fysSend( 'fys_tablistsync_disconnect', { removeOwnFile: $( 'remove-own' ).checked, forgetPassphrase: $( 'forget-passphrase' ).checked } );
		if ( conn && conn.type === 'nextcloud' ) {
			await fysNextcloudRevoke( conn.server, conn.username, conn.password ).catch( () => false );
		}
		fysMessage( fysT( 'optLoggedOut' ) );
		await fysFillSettings();
	} catch ( err ) {
		fysMessage( fysErrorText( err ), 'error' );
	}
	await fysShowConnection();
	await fysShowStatus();
} );

/* ------------------------------------------------------------------ */
/* Device + encryption                                                 */
/* ------------------------------------------------------------------ */

async function fysFillSettings() {
	const s = await fysGetSettings();
	const f = $settings.elements;
	f.deviceName.value = s.deviceName;
	f.deviceName.placeholder = await fysDeviceName( { ...s, deviceName: '' } );
	f.intervalMinutes.value = s.intervalMinutes;
	f.remoteFolder.value = s.remoteFolder;
	f.appearance.value = s.appearance;
	fysApplyTheme( s.appearance );
	f.syncTabs.checked = s.syncTabs;
	f.syncBookmarks.checked = s.syncBookmarks;
	f.syncHistory.checked = s.syncHistory;
	f.historyDays.value = s.historyDays;
	f.historyMax.value = s.historyMax;
	fysTransferHint();
	f.encrypt.checked = s.encrypt;
	f.passphrase.value = s.passphrase;
	f.rememberPassphrase.checked = s.rememberPassphrase !== false;
	fysEncryptionHint();
}

/** Visible warning while the encryption is off: the server sees everything in plain text. */
function fysEncryptionHint() {
	$( 'plain-warning' ).hidden = $settings.elements.encrypt.checked;
}

/** Hint: with nothing to transfer, the own file is removed from the server. */
function fysTransferHint() {
	const f = $settings.elements;
	$( 'transfer-off' ).hidden = f.syncTabs.checked || f.syncBookmarks.checked || f.syncHistory.checked;
	$( 'history-notice' ).hidden = ! f.syncHistory.checked;
	f.historyDays.disabled = ! f.syncHistory.checked;
	f.historyMax.disabled = ! f.syncHistory.checked;
}

$settings.elements.syncTabs.addEventListener( 'change', fysTransferHint );
$settings.elements.syncBookmarks.addEventListener( 'change', fysTransferHint );
$settings.elements.syncHistory.addEventListener( 'change', fysTransferHint );
$settings.elements.encrypt.addEventListener( 'change', fysEncryptionHint );

// Preview the appearance immediately.
$settings.elements.appearance.addEventListener( 'change', ( e ) => fysApplyTheme( e.target.value ) );

$settings.addEventListener( 'submit', async ( e ) => {
	e.preventDefault();
	const f = $settings.elements;
	if ( f.encrypt.checked && f.passphrase.value.length < 10 ) {
		fysMessage( fysT( 'err_passphrase_short' ), 'error' );
		return;
	}
	await fysSaveSettings( {
		deviceName: f.deviceName.value,
		intervalMinutes: f.intervalMinutes.value,
		remoteFolder: f.remoteFolder.value,
		appearance: f.appearance.value,
		syncTabs: f.syncTabs.checked,
		syncBookmarks: f.syncBookmarks.checked,
		syncHistory: f.syncHistory.checked,
		historyDays: f.historyDays.value,
		historyMax: f.historyMax.value,
		encrypt: f.encrypt.checked,
		passphrase: f.passphrase.value,
		rememberPassphrase: f.rememberPassphrase.checked,
	} );
	await fysFillSettings();
	fysMessage( fysT( 'optSaved' ) );
} );

/* ------------------------------------------------------------------ */
/* Maintenance                                                         */
/* ------------------------------------------------------------------ */

async function fysShowStatus() {
	const up = await fysGetLocal( KEYS.uploadState, {} );
	const cache = await fysGetLocal( KEYS.cache, null );
	const parts = [ fysT( 'optLastUpload', [ fysFormatTime( up.at ) ] ), fysT( 'optLastCheck', [ fysFormatTime( cache && cache.checkedAt ) ] ) ];
	if ( up.error ) {
		parts.push( fysErrorText( up.error ) );
	} else if ( cache && cache.error ) {
		parts.push( fysErrorText( cache.error ) );
	}
	$( 'status' ).textContent = parts.join( ' · ' );
	$( 'device-id' ).textContent = await fysGetDeviceId();
	await fysShowDevices();
}

/* ------------------------------------------------------------------ */
/* Detected devices                                                    */
/* ------------------------------------------------------------------ */

/** "today" / "1 day" / "n days" since a time stamp, "–" if unknown. */
function fysDaysText( ts ) {
	if ( ! ts ) {
		return '–';
	}
	const days = Math.max( 0, Math.floor( ( Date.now() - ts ) / 86400000 ) );
	if ( days === 0 ) {
		return fysT( 'optDaysToday' );
	}
	return days === 1 ? fysT( 'optDaysOne' ) : fysT( 'optDaysMany', [ String( days ) ] );
}

/**
 * All devices known from the list and history caches, plus this device.
 *
 * @return {Promise<Array>} [ { id, name, updated, own } ], this device first, then by name.
 */
async function fysKnownDevices() {
	const cache = await fysGetLocal( KEYS.cache, null );
	const history = await fysGetLocal( KEYS.historyCache, null );
	const ownId = await fysGetDeviceId();
	const map = new Map();
	for ( const source of [ cache, history ] ) {
		for ( const [ id, d ] of Object.entries( ( source && source.devices ) || {} ) ) {
			if ( ! d || id === ownId ) {
				continue;
			}
			const head = d.head || {};
			const known = map.get( id ) || { id, name: '', updated: 0, own: false };
			known.name = known.name || head.name || '';
			known.updated = Math.max( known.updated, Number( head.aktualisiert ) || 0 );
			map.set( id, known );
		}
	}
	const others = [ ...map.values() ].sort( ( a, b ) => ( a.name || a.id ).localeCompare( b.name || b.id, undefined, { sensitivity: 'base' } ) );
	const up = await fysGetLocal( KEYS.uploadState, {} );
	const own = { id: ownId, name: await fysDeviceName( await fysGetSettings() ), updated: up.at || 0, own: true };
	return hooks.applyFilters( 'fys_tablistsync_options_devices', [ own, ...others ] );
}

async function fysRemoveDeviceClick( device ) {
	const label = device.name || device.id;
	if ( ! window.confirm( fysT( 'optDevicesRemoveConfirm', [ label ] ) ) ) {
		return;
	}
	try {
		await fysSend( 'fys_tablistsync_remove_device', { id: device.id } );
		fysMessage( fysT( 'optDevicesRemoved', [ label ] ) );
	} catch ( err ) {
		fysMessage( fysErrorText( err ), 'error' );
	}
	await fysShowDevices();
}

async function fysShowDevices() {
	const devices = await fysKnownDevices();
	const rows = devices.map( ( d ) =>
		fysEl(
			'tr',
			{ class: d.own ? 'is-own' : null },
			fysEl( 'td', {}, d.name || '–' ),
			fysEl( 'td', {}, fysEl( 'code', {}, d.id ) ),
			fysEl( 'td', {}, fysDaysText( d.updated ) ),
			fysEl(
				'td',
				{ class: 'fys-tablistsync-devices-action' },
				d.own
					? fysEl( 'span', { class: 'fys-tablistsync-muted' }, fysT( 'optDevicesThis' ) )
					: fysEl( 'button', { type: 'button', class: 'fys-tablistsync-button', onclick: () => fysRemoveDeviceClick( d ) }, fysT( 'optDevicesRemove' ) )
			)
		)
	);
	const table = fysEl(
		'table',
		{ class: 'fys-tablistsync-devices-table' },
		fysEl(
			'thead',
			{},
			fysEl( 'tr', {}, fysEl( 'th', {}, fysT( 'optDevicesName' ) ), fysEl( 'th', {}, fysT( 'optDevicesId' ) ), fysEl( 'th', {}, fysT( 'optDevicesInactive' ) ), fysEl( 'td', {} ) )
		),
		fysEl( 'tbody', {}, rows )
	);
	const nodes = [ table ];
	if ( ! devices.some( ( d ) => ! d.own ) ) {
		nodes.push( fysEl( 'p', { class: 'fys-tablistsync-muted' }, fysT( 'optDevicesNone' ) ) );
	}
	$( 'devices' ).replaceChildren( ...nodes );
}

$( 'sync' ).addEventListener( 'click', async () => {
	fysMessage( fysT( 'optSyncing' ), 'info' );
	try {
		const r = await fysSend( 'fys_tablistsync_sync_now' );
		fysMessage( r.errors && r.errors.length ? fysErrorText( r.errors[ 0 ] ) : fysT( 'optSynced' ), r.errors && r.errors.length ? 'error' : 'ok' );
	} catch ( err ) {
		fysMessage( fysErrorText( err ), 'error' );
	}
	await fysShowStatus();
} );

$( 'new-id' ).addEventListener( 'click', async () => {
	if ( ! window.confirm( fysT( 'optNewIdConfirm' ) ) ) {
		return;
	}
	await fysSend( 'fys_tablistsync_new_device_id' );
	await fysShowStatus();
	fysMessage( fysT( 'optNewIdDone' ) );
} );

api.storage.onChanged.addListener( ( changes, area ) => {
	if ( area === 'local' && ( changes[ KEYS.uploadState ] || changes[ KEYS.cache ] || changes[ KEYS.historyCache ] ) ) {
		fysShowStatus();
	}
} );

( async () => {
	fysApplyI18n();
	fysLoginUi( 'form' );
	await fysShowConnection();
	await fysFillSettings();
	await fysShowStatus();
} )();

