/**
 * Service worker: schedule, events, messages.
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysTablistsyncApi as api, fysIsListableTab, fysIsOpenableUrl, fysWorkspaceIdOf } from './core/browser.js';
import { fysImportNodes } from './core/import.js';
import { fysTablistsyncHooks } from './core/hooks.js';
import { fysClient, fysDownload, fysDownloadHistory, fysErrorInfo, fysRemoveDevice, fysRemoveOwnFile, fysUpload, fysUploadHistory } from './core/sync.js';
import { fysGetDeviceId, fysGetLocal, fysGetSettings, fysRemoveLocal, fysSaveSettings, fysSessionArea, fysSetLocal, FYS_TABLISTSYNC_KEYS as KEYS } from './core/settings.js';

const FYS_ALARM_PERIODIC = 'fys_tablistsync_periodic';
const FYS_ALARM_DEBOUNCE = 'fys_tablistsync_upload_debounce';
const FYS_ALARM_HISTORY_DEBOUNCE = 'fys_tablistsync_history_debounce';

// Public API for add-on code in this worker (hooks).
globalThis.fysTablistsync = { hooks: fysTablistsyncHooks };

/* ------------------------------------------------------------------ */
/* Runs (serialised)                                                   */
/* ------------------------------------------------------------------ */

let fysQueue = Promise.resolve();

function fysSerial( task ) {
	const run = fysQueue.then( task, task );
	fysQueue = run.catch( () => {} );
	return run;
}

async function fysSetBadge( failed ) {
	await api.action.setBadgeText( { text: failed ? '!' : '' } );
	if ( failed ) {
		await api.action.setBadgeBackgroundColor( { color: '#b3261e' } );
	}
}

async function fysRecordUploadError( err ) {
	const state = await fysGetLocal( KEYS.uploadState, {} );
	state.error = err ? fysErrorInfo( err ) : null;
	await fysSetLocal( KEYS.uploadState, state );
}

/**
 * Upload (if changed) and download.
 *
 * @param {{upload?: boolean, download?: boolean, force?: boolean}} what Parts to run.
 */
function fysRun( what = { upload: true, download: true } ) {
	return fysSerial( async () => {
		const result = { upload: null, download: null, errors: [] };
		const conn = await fysGetLocal( KEYS.connection, null );
		if ( ! conn ) {
			await fysSetBadge( false );
			return result;
		}
		if ( what.upload ) {
			try {
				result.upload = await fysUpload( { force: what.force } );
				await fysRecordUploadError( null );
			} catch ( err ) {
				console.warn( '[fys-tablistsync] upload failed:', err );
				await fysRecordUploadError( err );
				result.errors.push( fysErrorInfo( err ) );
			}
		}
		if ( what.download ) {
			try {
				const cache = await fysDownload();
				result.download = { devices: Object.keys( cache.devices ).length };
			} catch ( err ) {
				console.warn( '[fys-tablistsync] download failed:', err );
				result.errors.push( fysErrorInfo( err ) );
			}
		}
		await fysSetBadge( result.errors.some( ( e ) => [ 'auth_failed', 'server_permission', 'no_passphrase' ].includes( e.code ) ) );
		return result;
	} );
}

/* History: own queue, so tabs and bookmarks never wait for it. */
let fysHistoryQueue = Promise.resolve();

function fysSerialHistory( task ) {
	const run = fysHistoryQueue.then( task, task );
	fysHistoryQueue = run.catch( () => {} );
	return run;
}

async function fysRecordHistoryError( err ) {
	const state = await fysGetLocal( KEYS.historyUploadState, {} );
	state.error = err ? fysErrorInfo( err ) : null;
	await fysSetLocal( KEYS.historyUploadState, state );
}

/**
 * Upload (if changed) and download of the history files.
 *
 * @param {{upload?: boolean, download?: boolean, force?: boolean}} what Parts to run.
 */
function fysRunHistory( what = { upload: true, download: true } ) {
	return fysSerialHistory( async () => {
		const result = { upload: null, download: null, errors: [] };
		if ( ! ( await fysGetLocal( KEYS.connection, null ) ) ) {
			return result;
		}
		if ( what.upload ) {
			try {
				result.upload = await fysUploadHistory( { force: what.force } );
				await fysRecordHistoryError( null );
			} catch ( err ) {
				console.warn( '[fys-tablistsync] history upload failed:', err );
				await fysRecordHistoryError( err );
				result.errors.push( fysErrorInfo( err ) );
			}
		}
		if ( what.download ) {
			try {
				const cache = await fysDownloadHistory();
				result.download = { devices: Object.keys( cache.devices ).length };
			} catch ( err ) {
				console.warn( '[fys-tablistsync] history download failed:', err );
				result.errors.push( fysErrorInfo( err ) );
			}
		}
		return result;
	} );
}

/** Tabs and bookmarks first; the history follows in its own queue (never awaited by the first run). */
function fysRunAll( what = { upload: true, download: true } ) {
	const main = fysRun( what );
	const history = main.then( () => fysRunHistory( what ), () => fysRunHistory( what ) );
	return { main, history };
}

async function fysSchedule() {
	const settings = await fysGetSettings();
	await api.alarms.create( FYS_ALARM_PERIODIC, { periodInMinutes: settings.intervalMinutes, delayInMinutes: 0.5 } );
}

/* ------------------------------------------------------------------ */
/* Events – registered synchronously at top level (MV3)                */
/* ------------------------------------------------------------------ */

api.runtime.onInstalled.addListener( () => {
	fysSchedule();
} );

api.runtime.onStartup.addListener( () => {
	fysSchedule();
	fysRunAll();
} );

api.alarms.onAlarm.addListener( ( alarm ) => {
	if ( alarm.name === FYS_ALARM_PERIODIC ) {
		fysRunAll();
	} else if ( alarm.name === FYS_ALARM_DEBOUNCE ) {
		fysRun( { upload: true, download: false } );
	} else if ( alarm.name === FYS_ALARM_HISTORY_DEBOUNCE ) {
		fysRunHistory( { upload: true, download: false } );
	}
} );

/** Any relevant tab change → upload 30 s after the last change. */
function fysTabsChanged() {
	api.alarms.create( FYS_ALARM_DEBOUNCE, { delayInMinutes: 0.5 } );
}

api.tabs.onCreated.addListener( fysTabsChanged );
api.tabs.onRemoved.addListener( fysTabsChanged );
api.tabs.onMoved.addListener( fysTabsChanged );
api.tabs.onAttached.addListener( fysTabsChanged );
api.tabs.onDetached.addListener( fysTabsChanged );
api.windows.onCreated.addListener( fysTabsChanged );
api.windows.onRemoved.addListener( fysTabsChanged );
api.tabs.onUpdated.addListener( ( tabId, change ) => {
	if ( 'url' in change || 'title' in change || 'pinned' in change || 'vivExtData' in change ) {
		fysTabsChanged();
	}
} );

/** Bookmark change → collect the tree anew and upload 30 s later (not while the browser imports). */
let fysBookmarkImport = false;

async function fysBookmarksChanged() {
	await fysSetLocal( KEYS.bookmarksDirty, true );
	if ( ! fysBookmarkImport ) {
		fysTabsChanged();
	}
}

if ( api.bookmarks ) {
	api.bookmarks.onCreated.addListener( fysBookmarksChanged );
	api.bookmarks.onRemoved.addListener( fysBookmarksChanged );
	api.bookmarks.onChanged.addListener( fysBookmarksChanged );
	api.bookmarks.onMoved.addListener( fysBookmarksChanged );
	if ( api.bookmarks.onChildrenReordered ) {
		api.bookmarks.onChildrenReordered.addListener( fysBookmarksChanged );
	}
	if ( api.bookmarks.onImportBegan ) {
		api.bookmarks.onImportBegan.addListener( () => {
			fysBookmarkImport = true;
		} );
		api.bookmarks.onImportEnded.addListener( () => {
			fysBookmarkImport = false;
			fysBookmarksChanged();
		} );
	}
}

/** History deleted in the browser → upload 30 s later, so it disappears on the server too. */
if ( api.history && api.history.onVisitRemoved ) {
	api.history.onVisitRemoved.addListener( () => {
		api.alarms.create( FYS_ALARM_HISTORY_DEBOUNCE, { delayInMinutes: 0.5 } );
	} );
}

api.windows.onFocusChanged.addListener( async ( windowId ) => {
	if ( windowId === api.windows.WINDOW_ID_NONE ) {
		return;
	}
	try {
		const win = await api.windows.get( windowId );
		if ( win.type === 'normal' && ! win.incognito ) {
			const before = await fysGetLocal( KEYS.lastWindow, null );
			if ( before !== windowId ) {
				await fysSetLocal( KEYS.lastWindow, windowId );
				fysTabsChanged();
			}
		}
	} catch ( e ) {
		// window vanished
	}
} );

api.storage.onChanged.addListener( ( changes, area ) => {
	// Passphrase kept only until the browser closes: a new one means a new run.
	if ( area === 'session' && changes[ KEYS.sessionPassphrase ] ) {
		fysRun( { upload: true, download: true } );
		fysRunHistory( { upload: true, download: true } );
		return;
	}
	if ( area !== 'local' ) {
		return;
	}
	if ( changes[ KEYS.settings ] ) {
		const a = changes[ KEYS.settings ].oldValue || {};
		const b = changes[ KEYS.settings ].newValue || {};
		if ( a.intervalMinutes !== b.intervalMinutes ) {
			fysSchedule();
		}
		const common = a.deviceName !== b.deviceName || a.encrypt !== b.encrypt || a.passphrase !== b.passphrase || a.remoteFolder !== b.remoteFolder;
		if ( common || a.syncTabs !== b.syncTabs || a.syncBookmarks !== b.syncBookmarks ) {
			fysRun( { upload: true, download: true } );
		}
		if ( common || a.syncHistory !== b.syncHistory || a.historyDays !== b.historyDays || a.historyMax !== b.historyMax ) {
			fysRunHistory( { upload: true, download: true } );
		}
	}
	if ( changes[ KEYS.workspaceNames ] ) {
		fysRun( { upload: true, download: false } );
	}
} );

/* ------------------------------------------------------------------ */
/* Messages from popup / options                                       */
/* ------------------------------------------------------------------ */

const fysHandlers = {
	/** Popup opened: download quietly (cache is shown already). */
	async fys_tablistsync_refresh() {
		const runs = fysRunAll( { upload: false, download: true } );
		return runs.main;
	},

	/** "Sync now": tabs + bookmarks first, then the history; answers when both are done. */
	async fys_tablistsync_sync_now() {
		const runs = fysRunAll( { upload: true, download: true, force: true } );
		const main = await runs.main;
		const history = await runs.history;
		return { ...main, history, errors: [ ...main.errors, ...history.errors ] };
	},

	/**
	 * Open one or more addresses (context menu). Runs here, so it completes even if the popup closes.
	 * mode: foreground (first tab in front, the others behind it) | background | window | incognito.
	 */
	async fys_tablistsync_open( msg ) {
		const urls = ( Array.isArray( msg.urls ) ? msg.urls : [] ).filter( fysIsOpenableUrl );
		if ( ! urls.length ) {
			return { opened: 0 };
		}
		if ( msg.mode === 'window' || msg.mode === 'incognito' ) {
			try {
				await api.windows.create( { url: urls, focused: true, incognito: msg.mode === 'incognito' } );
			} catch ( err ) {
				throw Object.assign( new Error( err.message ), { fysCode: msg.mode === 'incognito' ? 'incognito_failed' : 'open_failed' } );
			}
			return { opened: urls.length };
		}
		const created = [];
		for ( const url of urls ) {
			created.push( await api.tabs.create( { url, active: false } ) );
		}
		if ( msg.mode === 'foreground' ) {
			await api.tabs.update( created[ 0 ].id, { active: true } );
		}
		return { opened: urls.length };
	},

	/** Import nodes into a folder of the own bookmarks (context menu). */
	async fys_tablistsync_import( msg ) {
		const stats = await fysImportNodes( api.bookmarks, String( msg.parentId ), Array.isArray( msg.nodes ) ? msg.nodes : [] );
		await fysSetLocal( KEYS.importTarget, String( msg.parentId ) );
		return stats;
	},

	async fys_tablistsync_test() {
		const client = await fysClient();
		await client.test();
		return { ok: true };
	},

	async fys_tablistsync_remove_device( msg ) {
		await fysSerial( () => fysRemoveDevice( msg.id ) );
		return { ok: true };
	},

	/**
	 * Workspaces of the open windows, for naming them in the options.
	 * Currently unused: the naming section is hidden until Vivaldi offers a workspace API.
	 */
	async fys_tablistsync_local_workspaces() {
		const windows = await api.fysListedWindows( await fysGetLocal( KEYS.lastWindow, null ) );
		const tabs = windows.flatMap( ( w ) => w.tabs || [] );
		const map = new Map();
		for ( const tab of tabs ) {
			const id = fysWorkspaceIdOf( tab );
			if ( ! id || ! fysIsListableTab( tab ) ) {
				continue;
			}
			const e = map.get( id ) || { id, count: 0, samples: [] };
			e.count++;
			if ( e.samples.length < 3 ) {
				e.samples.push( tab.title || tab.url );
			}
			map.set( id, e );
		}
		return {
			workspaces: [ ...map.values() ],
			browser: await api.fysBrowserName(),
			names: await fysGetLocal( KEYS.workspaceNames, {} ),
		};
	},

	/** Connection was set up in the options page. */
	async fys_tablistsync_connected() {
		await fysSetLocal( KEYS.cache, { checkedAt: 0, error: null, devices: {} } );
		await fysSetLocal( KEYS.historyCache, { checkedAt: 0, error: null, devices: {} } );
		const runs = fysRunAll( { upload: true, download: true, force: true } );
		return runs.main;
	},

	/** Logout: optionally remove own file, then forget connection and cache. */
	async fys_tablistsync_disconnect( msg ) {
		if ( msg.removeOwnFile ) {
			await fysSerial( () => fysRemoveOwnFile() ).catch( () => {} );
		}
		await fysRemoveLocal( [ KEYS.connection, KEYS.cache, KEYS.uploadState, KEYS.bookmarks, KEYS.bookmarksDirty, KEYS.historyCache, KEYS.historyUploadState, KEYS.keys ] );
		if ( fysSessionArea() ) {
			await fysSessionArea().remove( KEYS.keys );
		}
		if ( msg.forgetPassphrase ) {
			await fysSaveSettings( { passphrase: '' } );
		}
		await fysSetBadge( false );
		return { ok: true };
	},

	async fys_tablistsync_new_device_id() {
		await fysSerial( () => fysRemoveOwnFile() ).catch( () => {} );
		await fysRemoveLocal( [ KEYS.deviceId, KEYS.salt, KEYS.uploadState, KEYS.historyUploadState ] );
		const id = await fysGetDeviceId();
		fysRunAll( { upload: true, download: true, force: true } );
		return { id };
	},
};

api.runtime.onMessage.addListener( ( msg, sender, sendResponse ) => {
	const handler = msg && fysHandlers[ msg.type ];
	if ( ! handler || sender.id !== api.runtime.id ) {
		return false;
	}
	handler( msg )
		.then( ( result ) => sendResponse( { ok: true, result } ) )
		.catch( ( err ) => sendResponse( { ok: false, error: fysErrorInfo( err ) } ) );
	return true;
} );
