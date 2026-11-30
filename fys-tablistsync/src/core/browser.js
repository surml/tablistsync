/**
 * Browser layer: the only place that talks to browser-specific APIs.
 * Chromium today; a Firefox port only needs changes in here.
 *
 * `fysTablistsyncApi.tabs`, `.storage` … resolve to `browser.*` (Firefox) or `chrome.*` (Chromium)
 * at call time; `fysTablistsyncApi.fys…()` are helper functions.
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

const FYS_INTERNAL_URL = /^(chrome|vivaldi|edge|brave|opera|about|chrome-extension|moz-extension|devtools|view-source|chrome-search|data|blob|javascript|file):/i;
const FYS_EMPTY_URL = /^(about:blank|about:newtab|about:home|chrome:\/\/newtab\/?|vivaldi:\/\/startpage\/?|edge:\/\/newtab\/?)$/i;

function fysRoot() {
	return globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
}

let fysDefaultIcon = null;
let fysBrowserNameCache = null;

function fysBytesToB64( buf ) {
	const bytes = new Uint8Array( buf );
	let bin = '';
	for ( let i = 0; i < bytes.length; i += 0x8000 ) {
		bin += String.fromCharCode.apply( null, bytes.subarray( i, i + 0x8000 ) );
	}
	return btoa( bin );
}

/** Parse Vivaldi's per-tab data (JSON string in tab.vivExtData). */
export function fysVivExtData( tab ) {
	const raw = tab && tab.vivExtData;
	if ( ! raw ) {
		return {};
	}
	if ( typeof raw === 'object' ) {
		return raw;
	}
	try {
		return JSON.parse( raw ) || {};
	} catch ( e ) {
		return {};
	}
}

/** Vivaldi reports workspace ids as (float) numbers – normalise to a string. */
export function fysWorkspaceIdOf( tab ) {
	const ext = fysVivExtData( tab );
	if ( ext.workspaceId === undefined || ext.workspaceId === null || ext.workspaceId === '' ) {
		return null;
	}
	const n = Number( ext.workspaceId );
	return Number.isFinite( n ) ? String( Math.round( n ) ) : String( ext.workspaceId );
}

/** Real, transferable tab? (no web panel, no internal or empty page) */
export function fysIsListableTab( tab ) {
	if ( ! tab || tab.id === -1 || fysVivExtData( tab ).panelId ) {
		return false;
	}
	const url = tab.url || tab.pendingUrl || '';
	return Boolean( url ) && ! FYS_EMPTY_URL.test( url ) && ! FYS_INTERNAL_URL.test( url );
}

/** Only these URLs may be opened from a remote list. */
export function fysIsOpenableUrl( url ) {
	return /^(https?|ftp):\/\//i.test( String( url || '' ) );
}

/** Vivaldi separators and similar placeholder entries in the bookmark tree. */
export function fysIsBookmarkSeparator( node ) {
	if ( ! node ) {
		return false;
	}
	if ( node.url && /^https?:\/\/bookmark\.vivaldi\.net\/separator/i.test( node.url ) ) {
		return true;
	}
	return /^\s*[-–—─_=·]{3,}\s*$/.test( node.title || '' ) && ( ! node.url || ! fysIsOpenableUrl( node.url ) );
}

/**
 * Vivaldi's trash is an ordinary bookmark folder; only its name identifies it (heuristic, top levels only).
 *
 * @param {object} node  Bookmark node.
 * @param {number} depth 1 = top-level folder.
 */
export function fysIsBookmarkTrash( node, depth ) {
	return Boolean( node ) && ! node.url && depth <= 2 && /^(papierkorb|trash|corbeille|papelera|cestino)$/i.test( String( node.title || '' ).trim() );
}

const fysHelpers = {
	/**
	 * Visited pages since a point in time, one item per address (last visit), newest first.
	 *
	 * @param {number} startTime Earliest visit (ms).
	 * @param {number} maxResults Upper bound of items requested from the browser.
	 * @return {Promise<Array<{url: string, title: string, lastVisitTime: number}>>}
	 */
	async fysHistoryItems( startTime, maxResults ) {
		const root = fysRoot();
		if ( ! root.history ) {
			return [];
		}
		const items = await root.history.search( { text: '', startTime, maxResults } );
		return ( items || [] ).sort( ( a, b ) => ( b.lastVisitTime || 0 ) - ( a.lastVisitTime || 0 ) );
	},

	/** Top-level bookmark folders (bookmarks bar, other bookmarks, …) with their subtrees. */
	async fysBookmarkRoots() {
		const root = fysRoot();
		if ( ! root.bookmarks ) {
			return [];
		}
		const tree = await root.bookmarks.getTree();
		return ( tree && tree[ 0 ] && tree[ 0 ].children ) || [];
	},

	/** Name of the running browser. */
	async fysBrowserName() {
		if ( fysBrowserNameCache ) {
			return fysBrowserNameCache;
		}
		const root = fysRoot();
		let name = 'Chromium';
		try {
			const tabs = await root.tabs.query( {} );
			const ua = ( globalThis.navigator && navigator.userAgent ) || '';
			const brands = ( globalThis.navigator && navigator.userAgentData && navigator.userAgentData.brands ) || [];
			// Vivaldi uses Chrome's user agent; recognise it by its own pages (remembered once seen).
			const seenVivaldi = ( await root.storage.local.get( 'fys_tablistsync_is_vivaldi' ) ).fys_tablistsync_is_vivaldi;
			const vivaldiTab = tabs.some( ( t ) => 'vivExtData' in t || /^vivaldi:/i.test( t.url || t.pendingUrl || '' ) );
			if ( vivaldiTab && ! seenVivaldi ) {
				await root.storage.local.set( { fys_tablistsync_is_vivaldi: true } );
			}
			if ( seenVivaldi || vivaldiTab || /Vivaldi/i.test( ua ) ) {
				name = 'Vivaldi';
			} else if ( globalThis.navigator && navigator.brave ) {
				name = 'Brave';
			} else if ( /Edg\//.test( ua ) ) {
				name = 'Edge';
			} else if ( /Firefox\//.test( ua ) ) {
				name = 'Firefox';
			} else if ( brands.some( ( b ) => /Opera/i.test( b.brand ) ) ) {
				name = 'Opera';
			} else if ( brands.some( ( b ) => /Google Chrome/i.test( b.brand ) ) ) {
				name = 'Chrome';
			}
		} catch ( e ) {
			// keep default
		}
		fysBrowserNameCache = name;
		return name;
	},

	async fysSystemName() {
		try {
			const info = await fysRoot().runtime.getPlatformInfo();
			return { win: 'Windows', linux: 'Linux', mac: 'macOS', cros: 'ChromeOS', android: 'Android', openbsd: 'OpenBSD' }[ info.os ] || info.os;
		} catch ( e ) {
			return '';
		}
	},

	/**
	 * All normal, non-private windows with tabs; the last active one first.
	 *
	 * @param {number|null} preferredId Id remembered from windows.onFocusChanged.
	 * @return {Promise<object[]>} Windows with populated tabs.
	 */
	async fysListedWindows( preferredId ) {
		const root = fysRoot();
		const all = ( await root.windows.getAll( { populate: true, windowTypes: [ 'normal' ] } ) ).filter( ( w ) => w.type === 'normal' && ! w.incognito );
		let firstId = preferredId;
		if ( ! all.some( ( w ) => w.id === firstId ) ) {
			try {
				firstId = ( await root.windows.getLastFocused( { windowTypes: [ 'normal' ] } ) ).id;
			} catch ( e ) {
				firstId = null;
			}
		}
		return all.sort( ( a, b ) => ( b.id === firstId ) - ( a.id === firstId ) );
	},

	/**
	 * Favicon of a page as data URL (32 px) from the browser's own icon cache –
	 * never fetched from the website. Null if the browser has none.
	 */
	async fysFaviconDataUrl( tab ) {
		const root = fysRoot();
		if ( tab.favIconUrl && /^data:image\//i.test( tab.favIconUrl ) && tab.favIconUrl.length < 60000 ) {
			return tab.favIconUrl; // Firefox and some pages provide data URLs directly
		}
		if ( ! root.runtime.getManifest().permissions.includes( 'favicon' ) ) {
			return null;
		}
		const load = async ( pageUrl ) => {
			const url = root.runtime.getURL( `/_favicon/?pageUrl=${ encodeURIComponent( pageUrl ) }&size=32` );
			const res = await fetch( url );
			if ( ! res.ok ) {
				return null;
			}
			const type = res.headers.get( 'Content-Type' ) || 'image/png';
			return `data:${ type.split( ';' )[ 0 ] };base64,${ fysBytesToB64( await res.arrayBuffer() ) }`;
		};
		try {
			if ( fysDefaultIcon === null ) {
				fysDefaultIcon = ( await load( 'https://fys-tablistsync.invalid/' ) ) || '';
			}
			const icon = await load( tab.url );
			return icon && icon !== fysDefaultIcon ? icon : null;
		} catch ( e ) {
			return null;
		}
	},
};

export const fysTablistsyncApi = new Proxy(
	{},
	{
		get( target, prop ) {
			if ( prop in fysHelpers ) {
				return fysHelpers[ prop ];
			}
			return fysRoot()[ prop ];
		},
	}
);
