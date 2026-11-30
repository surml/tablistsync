/**
 * Upload of the own tab list and bookmarks, download of the other devices' lists, local cache.
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysTablistsyncApi as api, fysIsBookmarkSeparator, fysIsBookmarkTrash, fysIsListableTab, fysIsOpenableUrl, fysWorkspaceIdOf } from './browser.js';
import { fysTablistsyncHooks as hooks } from './hooks.js';
import { FysTablistsyncWebdav } from './webdav.js';
import { fysDeriveRawKey, fysPassphraseFingerprint, fysRandomSalt, FYS_TABLISTSYNC_ITERATIONS } from './crypto.js';

/** Limits for data from the server (never trust remote data). */
export const FYS_TABLISTSYNC_REMOTE_LIMITS = Object.freeze( {
	devices: 50, // other devices read per folder (newest first)
	fileBytes: 20 * 1024 * 1024, // one device or history file
	keyCache: 64, // cached derived keys
} );
import { fysBuildHistoryDoc, fysHistoryHash, fysParseHistoryFile, fysSerializeHistoryDoc } from './history-file.js';
import { fysBuildDeviceDoc, fysContentHash, fysCountBookmarks, fysParseDeviceFile, fysSerializeDeviceDoc } from './device-file.js';
import {
	fysDeviceName,
	fysGetConnection,
	fysGetDeviceId,
	fysGetLocal,
	fysGetSettings,
	fysIsAllowedServerUrl,
	fysKeyArea,
	fysOriginPattern,
	fysSetLocal,
	FYS_TABLISTSYNC_KEYS as KEYS,
} from './settings.js';

function fysErr( code, message ) {
	return Object.assign( new Error( message ), { fysCode: code } );
}

export function fysErrorInfo( err ) {
	return { code: ( err && err.fysCode ) || 'unknown', message: ( err && err.message ) || String( err ), at: Date.now() };
}

/** WebDAV client for the stored connection; checks the host permission. */
export async function fysClient( fetchImpl ) {
	const conn = await fysGetConnection();
	if ( ! conn || ! conn.webdavUrl ) {
		throw fysErr( 'not_connected', 'Not connected.' );
	}
	if ( ! fysIsAllowedServerUrl( conn.webdavUrl ) ) {
		throw fysErr( 'insecure_url', 'Only HTTPS servers are allowed.' );
	}
	const origin = fysOriginPattern( conn.webdavUrl );
	if ( api.permissions && ! ( await api.permissions.contains( { origins: [ origin ] } ) ) ) {
		throw fysErr( 'server_permission', 'No permission for the server.' );
	}
	return new FysTablistsyncWebdav( conn, fetchImpl );
}

/* ------------------------------------------------------------------ */
/* Keys                                                                */
/* ------------------------------------------------------------------ */

/**
 * Raw key for a salt, derived from the passphrase and cached.
 *
 * @return {Promise<string|null>} null if no passphrase is set.
 */
export async function fysKeyForSalt( salt, iterations = FYS_TABLISTSYNC_ITERATIONS ) {
	const settings = await fysGetSettings();
	if ( ! settings.passphrase ) {
		return null;
	}
	const fp = await fysPassphraseFingerprint( settings.passphrase );
	const cacheKey = `${ fp }:${ salt }:${ iterations }`;
	const area = fysKeyArea( settings );
	const cache = ( await area.get( KEYS.keys ) )[ KEYS.keys ] || {};
	if ( Object.prototype.hasOwnProperty.call( cache, cacheKey ) ) {
		return cache[ cacheKey ];
	}
	const raw = await fysDeriveRawKey( settings.passphrase, salt, iterations );
	// Keep the cache small: drop keys of other passphrases and the oldest entries.
	const kept = Object.entries( cache ).filter( ( [ k ] ) => k.startsWith( fp + ':' ) ).slice( -( FYS_TABLISTSYNC_REMOTE_LIMITS.keyCache - 1 ) );
	const next = Object.fromEntries( [ ...kept, [ cacheKey, raw ] ] );
	await area.set( { [ KEYS.keys ]: next } );
	return raw;
}

async function fysOwnEncryption( settings ) {
	if ( ! settings.encrypt ) {
		return null;
	}
	if ( ! settings.passphrase ) {
		throw fysErr( 'no_passphrase', 'Encryption enabled but no passphrase.' );
	}
	let salt = await fysGetLocal( KEYS.salt );
	if ( ! salt ) {
		salt = fysRandomSalt();
		await fysSetLocal( KEYS.salt, salt );
	}
	return { salt, rawKey: await fysKeyForSalt( salt ) };
}

/* ------------------------------------------------------------------ */
/* Tabs                                                                */
/* ------------------------------------------------------------------ */

/**
 * Collect the tabs of all normal windows (last active window first).
 * Each tab carries its window number (1 = last active) and – if the browser
 * provides it – its Vivaldi workspace.
 */
export async function fysCollectTabs() {
	const lastWindow = await fysGetLocal( KEYS.lastWindow, null );
	const windows = await api.fysListedWindows( lastWindow );
	const out = [];
	let number = 0;
	for ( const win of windows ) {
		const listable = ( win.tabs || [] ).filter( fysIsListableTab );
		if ( ! listable.length ) {
			continue;
		}
		number++;
		for ( const tab of listable ) {
			const entry = {
				url: tab.url || tab.pendingUrl,
				title: tab.title || '',
				pinned: Boolean( tab.pinned ),
				win: number,
				ws: fysWorkspaceIdOf( tab ),
				icon: await api.fysFaviconDataUrl( tab ),
			};
			if ( await hooks.applyFilters( 'fys_tablistsync_tab_include', true, entry, tab ) ) {
				out.push( entry );
			}
		}
	}
	return out;
}

/* ------------------------------------------------------------------ */
/* Bookmarks                                                           */
/* ------------------------------------------------------------------ */

/**
 * Walk the browser's bookmark tree into transferable nodes.
 * Skips bookmarklets, internal addresses, separators and the (Vivaldi) trash.
 *
 * @param {Array}  nodes Browser bookmark nodes.
 * @param {number} depth 1 = top-level folder.
 * @param {Array}  links Collects all bookmark entries (for the icons).
 */
async function fysWalkBookmarks( nodes, depth, links ) {
	const out = [];
	for ( const node of nodes || [] ) {
		if ( fysIsBookmarkSeparator( node ) ) {
			continue;
		}
		let entry;
		if ( node.url ) {
			if ( ! fysIsOpenableUrl( node.url ) ) {
				continue;
			}
			entry = { url: node.url, title: node.title || '', id: node.id, icon: null };
		} else {
			if ( fysIsBookmarkTrash( node, depth ) ) {
				continue;
			}
			entry = { folder: true, title: node.title || '', id: node.id, children: await fysWalkBookmarks( node.children, depth + 1, links ) };
		}
		if ( await hooks.applyFilters( 'fys_tablistsync_bookmark_include', true, entry, node, depth ) ) {
			out.push( entry );
			if ( ! entry.folder ) {
				links.push( entry );
			}
		}
	}
	return out;
}

/**
 * Collect the own bookmark tree (top-level folders) including favicons from the browser cache.
 *
 * @return {Promise<Array>} Nodes: { folder, title, id, children } | { url, title, id, icon }.
 */
export async function fysCollectBookmarks() {
	const links = [];
	const tree = await fysWalkBookmarks( await api.fysBookmarkRoots(), 1, links );
	const byUrl = new Map();
	const urls = [ ...new Set( links.map( ( l ) => l.url ) ) ];
	for ( let i = 0; i < urls.length; i += 16 ) {
		const chunk = urls.slice( i, i + 16 );
		const icons = await Promise.all( chunk.map( ( url ) => api.fysFaviconDataUrl( { url } ) ) );
		chunk.forEach( ( url, n ) => byUrl.set( url, icons[ n ] ) );
	}
	for ( const link of links ) {
		link.icon = byUrl.get( link.url ) || null;
	}
	return hooks.applyFilters( 'fys_tablistsync_bookmarks_tree', tree );
}

/**
 * Own bookmark tree from the local store; collected anew only after a bookmark change or when refresh is due.
 *
 * @param {boolean} refresh Collect anew (heartbeat, "sync now").
 */
export async function fysLocalBookmarks( refresh ) {
	const stored = await fysGetLocal( KEYS.bookmarks, null );
	const dirty = await fysGetLocal( KEYS.bookmarksDirty, false );
	if ( stored && Array.isArray( stored.tree ) && ! dirty && ! refresh ) {
		return stored.tree;
	}
	const tree = await fysCollectBookmarks();
	await fysSetLocal( KEYS.bookmarks, { at: Date.now(), tree } );
	await fysSetLocal( KEYS.bookmarksDirty, false );
	return tree;
}

/* ------------------------------------------------------------------ */
/* Upload                                                              */
/* ------------------------------------------------------------------ */

/**
 * Upload the own list if it changed (or the heartbeat is due, or force).
 * With neither tabs nor bookmarks enabled, the own file is removed from the server once.
 *
 * @param {{force?: boolean}} opts Options.
 * @return {Promise<{uploaded: boolean, tabs: number, bookmarks: number|null, off?: boolean}>}
 */
export async function fysUpload( opts = {} ) {
	const settings = await fysGetSettings();
	const client = await fysClient();
	const state = await fysGetLocal( KEYS.uploadState, {} );

	if ( ! settings.syncTabs && ! settings.syncBookmarks ) {
		const marker = 'off:' + settings.remoteFolder;
		if ( state.hash !== marker || opts.force ) {
			await client.remove( `${ settings.remoteFolder }/${ await fysGetDeviceId() }.json` );
			await fysSetLocal( KEYS.uploadState, { hash: marker, at: Date.now(), error: null } );
		}
		return { uploaded: false, tabs: 0, bookmarks: null, off: true };
	}

	const heartbeatDue = ! state.at || Date.now() - state.at > settings.heartbeatHours * 3600000;
	const device = {
		name: await fysDeviceName( settings ),
		id: await fysGetDeviceId(),
		browser: await api.fysBrowserName(),
		system: await api.fysSystemName(),
	};
	const tabs = settings.syncTabs ? await fysCollectTabs() : [];
	const bookmarks = settings.syncBookmarks ? await fysLocalBookmarks( Boolean( opts.force ) || heartbeatDue ) : null;
	const kinds = [ ...( settings.syncTabs ? [ 'tabs' ] : [] ), ...( settings.syncBookmarks ? [ 'lesezeichen' ] : [] ) ];
	const names = await fysGetLocal( KEYS.workspaceNames, {} );
	let doc = fysBuildDeviceDoc( device, tabs, names, new Date(), { kinds, bookmarks } );
	doc = await hooks.applyFilters( 'fys_tablistsync_device_doc', doc );

	const enc = await fysOwnEncryption( settings );
	const hash = ( await fysContentHash( doc ) ) + ( enc ? ':enc:' + enc.salt : ':plain' ) + ':' + settings.remoteFolder;
	const bookmarkCount = bookmarks ? fysCountBookmarks( doc.lesezeichen ) : null;
	if ( ! opts.force && state.hash === hash && ! heartbeatDue ) {
		return { uploaded: false, tabs: tabs.length, bookmarks: bookmarkCount };
	}

	await client.putCreating( settings.remoteFolder, `${ device.id }.json`, await fysSerializeDeviceDoc( doc, enc ) );
	await fysSetLocal( KEYS.uploadState, { hash, at: Date.now(), error: null } );
	await hooks.doAction( 'fys_tablistsync_after_upload', doc );
	return { uploaded: true, tabs: tabs.length, bookmarks: bookmarkCount };
}

/* ------------------------------------------------------------------ */
/* Download                                                            */
/* ------------------------------------------------------------------ */

/**
 * Cache layout: { checkedAt, error, devices: { [id]: { version, file, head, status, content, error } } }
 */
export async function fysGetCache() {
	return fysGetLocal( KEYS.cache, { checkedAt: 0, error: null, devices: {} } );
}

/**
 * Download changed files of the other devices into the cache.
 *
 * @return {Promise<object>} Cache.
 */
export async function fysDownload() {
	const settings = await fysGetSettings();
	const cache = await fysGetCache();
	const ownId = await fysGetDeviceId();
	const fp = settings.passphrase ? await fysPassphraseFingerprint( settings.passphrase ) : '';

	let client;
	let entries;
	try {
		client = await fysClient();
		entries = await client.list( settings.remoteFolder );
	} catch ( err ) {
		cache.error = fysErrorInfo( err );
		cache.checkedAt = Date.now();
		await fysSetLocal( KEYS.cache, cache );
		throw err;
	}

	const seen = new Set();
	for ( const entry of fysRemoteFiles( entries, ownId ) ) {
		const id = entry.id;
		seen.add( id );
		// Re-read when the file changed or the passphrase changed (locked/failed files may open now).
		const version = `${ entry.etag }|${ entry.modified }|${ entry.size }|${ fp }|${ settings.encrypt ? 'enc' : 'any' }`;
		const cached = cache.devices[ id ];
		if ( cached && cached.version === version && ! cached.error ) {
			continue;
		}
		try {
			const text = await client.get( `${ settings.remoteFolder }/${ entry.name }`, FYS_TABLISTSYNC_REMOTE_LIMITS.fileBytes );
			if ( text === null ) {
				continue;
			}
			const parsed = await fysParseDeviceFile( text, fysKeyForSalt, { requireEncrypted: settings.encrypt } );
			cache.devices[ id ] = await hooks.applyFilters(
				'fys_tablistsync_device_loaded',
				{ version, file: entry.name, head: parsed.head, status: parsed.status, content: parsed.content, error: null },
				id
			);
		} catch ( err ) {
			cache.devices[ id ] = { ...( cached || {} ), version, file: entry.name, error: fysErrorInfo( err ), status: cached ? cached.status : 'invalid' };
		}
	}
	for ( const id of Object.keys( cache.devices ) ) {
		if ( ! seen.has( id ) ) {
			delete cache.devices[ id ];
		}
	}
	cache.checkedAt = Date.now();
	cache.error = null;
	await fysSetLocal( KEYS.cache, cache );
	await hooks.doAction( 'fys_tablistsync_after_download', cache );
	return cache;
}

/** Device ids are UUIDs; anything else in the folder is ignored. */
const FYS_DEVICE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * Files of other devices in a folder listing: valid names only, newest first, at most FYS_TABLISTSYNC_REMOTE_LIMITS.devices.
 * Files above the size limit are skipped.
 *
 * @param {Array}  entries PROPFIND entries.
 * @param {string} ownId   Own device id.
 * @return {Array} Entries with id.
 */
export function fysRemoteFiles( entries, ownId ) {
	return entries
		.filter( ( e ) => ! e.isDir && /\.json$/i.test( e.name ) )
		.map( ( e ) => ( { ...e, id: e.name.replace( /\.json$/i, '' ) } ) )
		.filter( ( e ) => e.id !== ownId && FYS_DEVICE_ID.test( e.id ) && e.size <= FYS_TABLISTSYNC_REMOTE_LIMITS.fileBytes )
		.sort( ( a, b ) => ( Date.parse( b.modified ) || 0 ) - ( Date.parse( a.modified ) || 0 ) )
		.slice( 0, FYS_TABLISTSYNC_REMOTE_LIMITS.devices );
}

/** Delete the files (list + history) of another (inactive) device from the server. */
export async function fysRemoveDevice( id ) {
	if ( ! FYS_DEVICE_ID.test( String( id ) ) ) {
		throw fysErr( 'invalid_file', 'Invalid device id.' );
	}
	const settings = await fysGetSettings();
	const cache = await fysGetCache();
	const history = await fysGetHistoryCache();
	const file = cache.devices[ id ] ? cache.devices[ id ].file : `${ id }.json`;
	const historyFile = history.devices[ id ] ? history.devices[ id ].file : `${ id }.json`;
	const client = await fysClient();
	await client.remove( `${ settings.remoteFolder }/${ file }` );
	await client.remove( `${ fysHistoryFolder( settings ) }/${ historyFile }` );
	delete cache.devices[ id ];
	delete history.devices[ id ];
	await fysSetLocal( KEYS.cache, cache );
	await fysSetLocal( KEYS.historyCache, history );
}

/** Delete the own files (e.g. on logout or new device id). */
export async function fysRemoveOwnFile() {
	const settings = await fysGetSettings();
	const client = await fysClient();
	const id = await fysGetDeviceId();
	await client.remove( `${ settings.remoteFolder }/${ id }.json` );
	await client.remove( `${ fysHistoryFolder( settings ) }/${ id }.json` );
	await fysSetLocal( KEYS.uploadState, {} );
	await fysSetLocal( KEYS.historyUploadState, {} );
}

/* ------------------------------------------------------------------ */
/* History (separate file, separate run)                               */
/* ------------------------------------------------------------------ */

/** Server folder of the history files. */
export function fysHistoryFolder( settings ) {
	return `${ settings.remoteFolder }/verlauf`;
}

/**
 * Collect the own history within the limits (days, count), one entry per address, newest first.
 * Favicons come from the browser cache, looked up once per host.
 *
 * @param {object} settings Settings.
 * @return {Promise<Array<{url: string, title: string, lastVisitTime: number, icon: string|null}>>}
 */
export async function fysCollectHistory( settings ) {
	const since = Date.now() - settings.historyDays * 86400000;
	const raw = await api.fysHistoryItems( since, Math.ceil( settings.historyMax * 1.2 ) + 50 );
	const out = [];
	for ( const item of raw ) {
		if ( out.length >= settings.historyMax ) {
			break;
		}
		if ( ! item.url || ! fysIsOpenableUrl( item.url ) || ( item.lastVisitTime || 0 ) < since ) {
			continue;
		}
		const entry = { url: item.url, title: item.title || '', lastVisitTime: item.lastVisitTime || 0, icon: null };
		if ( await hooks.applyFilters( 'fys_tablistsync_history_include', true, entry, item ) ) {
			out.push( entry );
		}
	}
	const byHost = new Map();
	for ( const entry of out ) {
		let host = '';
		try {
			host = new URL( entry.url ).host;
		} catch ( e ) {
			// keep ''
		}
		if ( ! byHost.has( host ) ) {
			byHost.set( host, entry.url );
		}
		entry.host = host;
	}
	const hosts = [ ...byHost.keys() ];
	const iconByHost = new Map();
	for ( let i = 0; i < hosts.length; i += 16 ) {
		const chunk = hosts.slice( i, i + 16 );
		const icons = await Promise.all( chunk.map( ( h ) => api.fysFaviconDataUrl( { url: byHost.get( h ) } ) ) );
		chunk.forEach( ( h, n ) => iconByHost.set( h, icons[ n ] ) );
	}
	for ( const entry of out ) {
		entry.icon = iconByHost.get( entry.host ) || null;
		delete entry.host;
	}
	return out;
}

/**
 * Upload the own history if it changed (or heartbeat/force). Removes the own history file once if switched off.
 *
 * @param {{force?: boolean}} opts Options.
 * @return {Promise<{uploaded: boolean, entries: number, off?: boolean}>}
 */
export async function fysUploadHistory( opts = {} ) {
	const settings = await fysGetSettings();
	const client = await fysClient();
	const state = await fysGetLocal( KEYS.historyUploadState, {} );
	const id = await fysGetDeviceId();
	const folder = fysHistoryFolder( settings );

	if ( ! settings.syncHistory ) {
		const marker = 'off:' + folder;
		if ( state.hash !== marker || opts.force ) {
			await client.remove( `${ folder }/${ id }.json` );
			await fysSetLocal( KEYS.historyUploadState, { hash: marker, at: Date.now(), error: null } );
		}
		return { uploaded: false, entries: 0, off: true };
	}

	const device = { name: await fysDeviceName( settings ), id, browser: await api.fysBrowserName(), system: await api.fysSystemName() };
	let doc = fysBuildHistoryDoc( device, await fysCollectHistory( settings ) );
	doc = await hooks.applyFilters( 'fys_tablistsync_history_doc', doc );
	const enc = await fysOwnEncryption( settings );
	const hash = ( await fysHistoryHash( doc ) ) + ( enc ? ':enc:' + enc.salt : ':plain' ) + ':' + folder;
	const heartbeatDue = ! state.at || Date.now() - state.at > settings.heartbeatHours * 3600000;
	if ( ! opts.force && state.hash === hash && ! heartbeatDue ) {
		return { uploaded: false, entries: doc.verlauf.length };
	}
	await client.putCreating( folder, `${ id }.json`, await fysSerializeHistoryDoc( doc, enc ) );
	await fysSetLocal( KEYS.historyUploadState, { hash, at: Date.now(), error: null } );
	await hooks.doAction( 'fys_tablistsync_after_history_upload', doc );
	return { uploaded: true, entries: doc.verlauf.length };
}

/** History cache: { checkedAt, error, devices: { [id]: { version, file, head, status, content, error } } } */
export async function fysGetHistoryCache() {
	return fysGetLocal( KEYS.historyCache, { checkedAt: 0, error: null, devices: {} } );
}

/** Download changed history files of the other devices. */
export async function fysDownloadHistory() {
	const settings = await fysGetSettings();
	const cache = await fysGetHistoryCache();
	const ownId = await fysGetDeviceId();
	const fp = settings.passphrase ? await fysPassphraseFingerprint( settings.passphrase ) : '';
	const folder = fysHistoryFolder( settings );
	let client;
	let entries;
	try {
		client = await fysClient();
		entries = await client.list( folder );
	} catch ( err ) {
		cache.error = fysErrorInfo( err );
		cache.checkedAt = Date.now();
		await fysSetLocal( KEYS.historyCache, cache );
		throw err;
	}
	const seen = new Set();
	for ( const entry of fysRemoteFiles( entries, ownId ) ) {
		const id = entry.id;
		seen.add( id );
		const version = `${ entry.etag }|${ entry.modified }|${ entry.size }|${ fp }|${ settings.encrypt ? 'enc' : 'any' }`;
		const cached = cache.devices[ id ];
		if ( cached && cached.version === version && ! cached.error ) {
			continue;
		}
		try {
			const text = await client.get( `${ folder }/${ entry.name }`, FYS_TABLISTSYNC_REMOTE_LIMITS.fileBytes );
			if ( text === null ) {
				continue;
			}
			const parsed = await fysParseHistoryFile( text, fysKeyForSalt, { requireEncrypted: settings.encrypt } );
			cache.devices[ id ] = await hooks.applyFilters(
				'fys_tablistsync_history_loaded',
				{ version, file: entry.name, head: parsed.head, status: parsed.status, content: parsed.content, error: null },
				id
			);
		} catch ( err ) {
			cache.devices[ id ] = { ...( cached || {} ), version, file: entry.name, error: fysErrorInfo( err ), status: cached ? cached.status : 'invalid' };
		}
	}
	for ( const id of Object.keys( cache.devices ) ) {
		if ( ! seen.has( id ) ) {
			delete cache.devices[ id ];
		}
	}
	cache.checkedAt = Date.now();
	cache.error = null;
	await fysSetLocal( KEYS.historyCache, cache );
	return cache;
}
