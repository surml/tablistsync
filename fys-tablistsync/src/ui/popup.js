/**
 * Popup: one tab (Reiter) per other device; below it the views "Tabs" and "Lesezeichen".
 * Windows / top-level bookmark folders as accordion tiles, bookmark subfolders as a collapsible tree.
 * Shows the cache immediately, refreshes quietly in the background.
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysTablistsyncApi as api, fysIsOpenableUrl } from '../core/browser.js';
import { fysTablistsyncHooks as hooks } from '../core/hooks.js';
import { fysCountBookmarks } from '../core/device-file.js';
import { fysBookmarkLinks, fysBookmarkToImport, fysCloseMenu, fysMenuInit, fysMenuRegister } from './popup-menu.js';
import { fysGetLocal, fysGetSettings, fysSetLocal, FYS_TABLISTSYNC_KEYS as KEYS } from '../core/settings.js';
import { fysApplyI18n, fysApplyTheme, fysEl, fysErrorText, fysFormatTime, fysSend, fysT } from './common.js';

const $notice = document.getElementById( 'fys-tablistsync-notice' );
const $devices = document.getElementById( 'fys-tablistsync-devices' );
const $views = document.getElementById( 'fys-tablistsync-views' );
const $panel = document.getElementById( 'fys-tablistsync-panel' );

const FYS_TILE_TITLES = 3;
const fysLocalIcons = new Map();
const FYS_MIN_LIST_HEIGHT = 80;

const fysState = {
	selected: null, // device id
	view: 'tabs', // tabs | bookmarks (remembered, same for all devices)
	expanded: {}, // "device|view" → tile index (only for this popup session)
	openFolders: new Set(), // "device|folder id" (only for this popup session)
	history: { devices: {} }, // history cache (separate files)
	historyShown: { devices: {} }, // history as shown (filtered while searching)
	searchOpen: false,
	terms: [], // search words (lower case); empty = no search
	searchClosed: new Set(), // tiles/folders closed by hand while searching
	viewClickedOn: null, // device id on which the current view was picked by hand
	settings: null,
};

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function fysDaysSince( ts ) {
	return ts ? Math.floor( ( Date.now() - ts ) / 86400000 ) : Infinity;
}

function fysIsInactive( device ) {
	return fysDaysSince( device.head && device.head.aktualisiert ) >= fysState.settings.inactiveDays;
}

/**
 * Devices from the list cache, plus devices that only share their history
 * (tabs and bookmarks switched off → no list file, but a history file).
 */
function fysSortedDevices( cache, history ) {
	const devices = Object.fromEntries( Object.entries( cache.devices || {} ).filter( ( [ , d ] ) => d && d.head ) );
	for ( const [ id, h ] of Object.entries( ( history && history.devices ) || {} ) ) {
		if ( h && h.head && ! devices[ id ] ) {
			devices[ id ] = { head: { ...h.head, inhalt: [] }, status: 'ok', content: { arbeitsbereiche: [], lesezeichen: null, icons: {} }, historyOnly: true };
		}
	}
	return Object.entries( devices )
		.sort( ( a, b ) => a[ 1 ].head.name.localeCompare( b[ 1 ].head.name, undefined, { sensitivity: 'base' } ) );
}

async function fysOpen( url, background ) {
	if ( ! fysIsOpenableUrl( url ) ) {
		return;
	}
	await api.tabs.create( { url, active: ! background } );
	if ( ! background ) {
		window.close();
	}
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

/** Does a text contain all search words (case-insensitive, any order)? */
function fysMatches( ...texts ) {
	const hay = texts.join( ' ' ).toLocaleLowerCase();
	return fysState.terms.every( ( t ) => hay.includes( t ) );
}

/** Text with the search words emphasised (bold, never red). */
function fysHighlight( text ) {
	text = String( text );
	if ( ! fysState.terms.length ) {
		return text;
	}
	const lower = text.toLocaleLowerCase();
	const marks = new Array( text.length ).fill( false );
	for ( const term of fysState.terms ) {
		for ( let i = lower.indexOf( term ); i !== -1; i = lower.indexOf( term, i + 1 ) ) {
			marks.fill( true, i, i + term.length );
		}
	}
	const out = [];
	let start = 0;
	for ( let i = 1; i <= text.length; i++ ) {
		if ( i === text.length || marks[ i ] !== marks[ start ] ) {
			const part = text.slice( start, i );
			out.push( marks[ start ] ? fysEl( 'mark', { class: 'fys-tablistsync-hit' }, part ) : part );
			start = i;
		}
	}
	return out;
}

/** Bookmark nodes with hits; a folder whose name matches keeps its whole content. */
function fysFilterBookmarks( nodes ) {
	const out = [];
	for ( const node of nodes || [] ) {
		if ( node.eintraege ) {
			if ( fysMatches( node.ordner ) ) {
				out.push( node );
			} else {
				const eintraege = fysFilterBookmarks( node.eintraege );
				if ( fysCountBookmarks( eintraege ) ) {
					out.push( { ...node, eintraege } );
				}
			}
		} else if ( fysMatches( node.titel, node.url ) ) {
			out.push( node );
		}
	}
	return out;
}

/** Device (list file) reduced to the hits of the current search. */
function fysFilterDevice( device ) {
	if ( ! fysState.terms.length || ! device.content ) {
		return device;
	}
	const c = device.content;
	return {
		...device,
		content: {
			...c,
			arbeitsbereiche: c.arbeitsbereiche.map( ( ws ) => ( { ...ws, tabs: ws.tabs.filter( ( t ) => fysMatches( t.titel, t.url ) ) } ) ).filter( ( ws ) => ws.tabs.length ),
			lesezeichen: c.lesezeichen ? fysFilterBookmarks( c.lesezeichen ) : c.lesezeichen,
		},
	};
}

/** History entry reduced to the hits of the current search. */
function fysFilterHistory( entry ) {
	if ( ! fysState.terms.length || ! entry || ! entry.content ) {
		return entry;
	}
	return { ...entry, content: { ...entry.content, verlauf: entry.content.verlauf.filter( ( e ) => fysMatches( e.titel, e.url ) ) } };
}

/** Number of hits of a device over all views (null without search). */
function fysHits( device, history ) {
	if ( ! fysState.terms.length ) {
		return null;
	}
	let n = 0;
	if ( device.content ) {
		n += device.content.arbeitsbereiche.reduce( ( sum, ws ) => sum + ws.tabs.length, 0 );
		n += device.content.lesezeichen ? fysCountBookmarks( device.content.lesezeichen ) : 0;
	}
	if ( history && history.content ) {
		n += history.content.verlauf.length;
	}
	return n;
}

/** Text shown for an empty list: "no hits" while searching. */
function fysEmptyText( key ) {
	return fysT( fysState.terms.length ? 'popupNoHits' : key );
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

/** Icon from the own browser cache, shown monochrome when the file brings none (no external request). */
function fysLocalIcon( url ) {
	if ( ! fysLocalIcons.has( url ) ) {
		fysLocalIcons.set( url, fysIsOpenableUrl( url ) ? api.fysFaviconDataUrl( { url } ).catch( () => null ) : Promise.resolve( null ) );
	}
	return fysLocalIcons.get( url );
}

/**
 * One entry (tab or bookmark): favicon, title, URL; click opens it.
 *
 * @param {{url: string, titel: string, angeheftet?: boolean, icon: string|null}} item Entry.
 * @param {Object} icons Icons of the device file.
 * @param {{kind: string, device: string, ref: string}} ctx Context (also as data attributes, e.g. for a later context menu).
 */
function fysRenderEntry( item, icons, ctx ) {
	const icon = item.icon && icons[ item.icon ] ? icons[ item.icon ] : null;
	const placeholder = fysEl( 'span', { class: 'fys-tablistsync-favicon fys-tablistsync-favicon--none', 'aria-hidden': 'true' } );
	const link = fysEl(
		'a',
		{
			class: 'fys-tablistsync-entry',
			href: fysIsOpenableUrl( item.url ) ? item.url : null,
			title: `${ item.titel }\n${ item.url }`,
			'data-fys-kind': ctx.kind,
			'data-fys-device': ctx.device,
			'data-fys-ref': ctx.ref,
		},
		icon ? fysEl( 'img', { class: 'fys-tablistsync-favicon', src: icon, alt: '', width: '32', height: '32' } ) : placeholder,
		fysEl(
			'span',
			{ class: 'fys-tablistsync-entry-text' },
			fysEl( 'span', { class: 'fys-tablistsync-entry-title' }, item.angeheftet ? fysEl( 'span', { class: 'fys-tablistsync-pin', title: fysT( 'popupPinned' ) }, '📌' ) : null, fysHighlight( item.titel ) ),
			fysEl(
				'span',
				{ class: 'fys-tablistsync-entry-url' },
				item.zeit ? fysEl( 'time', { class: 'fys-tablistsync-entry-time', datetime: new Date( item.zeit ).toISOString() }, fysTimeOfDay( item.zeit ) ) : null,
				fysHighlight( item.url )
			)
		)
	);
	if ( ! icon ) {
		fysLocalIcon( item.url ).then( ( local ) => {
			if ( local && placeholder.isConnected ) {
				placeholder.replaceWith( fysEl( 'img', { class: 'fys-tablistsync-favicon fys-tablistsync-favicon--local', src: local, alt: '', width: '32', height: '32' } ) );
			}
		} );
	}
	link.addEventListener( 'click', ( e ) => {
		e.preventDefault();
		fysOpen( item.url, e.ctrlKey || e.metaKey || e.shiftKey );
	} );
	link.addEventListener( 'auxclick', ( e ) => {
		if ( e.button === 1 ) {
			e.preventDefault();
			fysOpen( item.url, true );
		}
	} );
	fysMenuRegister( link, { group: false, label: item.titel, items: () => [ { titel: item.titel, url: item.url } ], nodes: () => [ { title: item.titel, url: item.url } ] } );
	const li = fysEl( 'li', {}, link );
	fysEntryHook( li, { ...ctx, item } );
	return li;
}

function fysTimeOfDay( ms ) {
	return new Date( ms ).toLocaleTimeString( api.i18n.getUILanguage(), { hour: '2-digit', minute: '2-digit' } );
}

/** "Heute", "Gestern" or the date of a day. */
function fysDayLabel( dayStart ) {
	const today = new Date();
	today.setHours( 0, 0, 0, 0 );
	const diff = Math.round( ( today.getTime() - dayStart ) / 86400000 );
	if ( diff === 0 ) {
		return fysT( 'popupToday' );
	}
	if ( diff === 1 ) {
		return fysT( 'popupYesterday' );
	}
	return new Date( dayStart ).toLocaleDateString( api.i18n.getUILanguage(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' } );
}

/** History: one tile per day (newest first), entries newest first with the time of the last visit. */
function fysRenderHistory( id, entry ) {
	const { verlauf, icons } = entry.content;
	if ( ! verlauf.length ) {
		return fysEl( 'p', { class: 'fys-tablistsync-hint' }, fysEmptyText( 'popupNoHistory' ) );
	}
	const days = new Map();
	verlauf.forEach( ( item, index ) => {
		const d = new Date( item.zeit );
		d.setHours( 0, 0, 0, 0 );
		const key = d.getTime();
		if ( ! days.has( key ) ) {
			days.set( key, [] );
		}
		days.get( key ).push( { item, index } );
	} );
	return fysRenderTiles(
		`${ id }|history`,
		[ ...days.entries() ]
			.sort( ( a, b ) => b[ 0 ] - a[ 0 ] )
			.map( ( [ day, items ] ) => ( {
				label: fysDayLabel( day ),
				named: true,
				count: items.length,
				menu: fysGroupMenu(
					`${ entry.head.name } – ${ fysT( 'popupHistoryFolder', [ new Date( day ).toLocaleDateString( api.i18n.getUILanguage() ) ] ) }`,
					items.map( ( x ) => x.item )
				),
				body: () => fysEl( 'ul', { class: 'fys-tablistsync-entries' }, items.map( ( { item, index } ) => fysRenderEntry( item, icons, { kind: 'history', device: id, ref: String( index ) } ) ) ),
			} ) )
	);
}

/** Let add-ons adjust a rendered entry or folder (filter "fys_tablistsync_popup_entry"). */
function fysEntryHook( el, ctx ) {
	if ( ! hooks.hasFilter( 'fys_tablistsync_popup_entry' ) ) {
		return;
	}
	hooks.applyFilters( 'fys_tablistsync_popup_entry', el, ctx ).then( ( result ) => {
		if ( result && result !== el && el.isConnected ) {
			el.replaceWith( result );
		}
	} );
}

/** Menu target for a group of entries (window, day) imported as one folder. */
function fysGroupMenu( folderTitle, entries ) {
	return {
		group: true,
		label: folderTitle,
		items: () => entries.map( ( e ) => ( { titel: e.titel, url: e.url } ) ),
		nodes: () => [ { folder: true, title: folderTitle, children: entries.map( ( e ) => ( { title: e.titel, url: e.url } ) ) } ],
	};
}

/** Add (on = true) or remove a key. */
function fysToggleSet( set, key, on ) {
	if ( on ) {
		set.add( key );
	} else {
		set.delete( key );
	}
}

/** Re-render and keep the scroll position (folder / tile toggles). */
function fysRerender() {
	fysCloseMenu();
	const scroll = $panel.scrollTop;
	fysRender().then( () => {
		$panel.scrollTop = scroll;
	} );
}

function fysTileLabel( ws ) {
	if ( ws.name ) {
		return ws.name;
	}
	const titles = ws.tabs.slice( 0, FYS_TILE_TITLES ).map( ( t ) => t.titel );
	return titles.join( ', ' ) + ( ws.tabs.length > FYS_TILE_TITLES ? ', …' : '' );
}

/**
 * Accordion of tiles: the open one shows its body, opening one closes the others.
 *
 * @param {string} key    State key (device + view).
 * @param {Array<{label: string, named: boolean, count: number, body: Function}>} tiles Tiles.
 */
function fysRenderTiles( key, tiles ) {
	const openIndex = Math.min( fysState.expanded[ key ] ?? 0, tiles.length - 1 );
	const list = fysEl( 'div', { class: 'fys-tablistsync-tiles' } );
	const searching = fysState.terms.length > 0;
	tiles.forEach( ( t, index ) => {
		const searchKey = `${ key }|${ t.label }`;
		const open = searching ? ! fysState.searchClosed.has( searchKey ) : index === openIndex;
		const bodyId = `fys-tablistsync-tile-${ index }`;
		const tileBtn = fysEl(
				'button',
				{
					type: 'button',
					class: 'fys-tablistsync-tile' + ( open ? ' is-open' : '' ) + ( t.named ? ' has-name' : '' ),
					'aria-expanded': open ? 'true' : 'false',
					'aria-controls': bodyId,
					title: t.label,
					'data-fys-search-key': searching ? searchKey : null,
					onclick: () => {
						if ( searching ) {
							fysToggleSet( fysState.searchClosed, searchKey, open );
						} else {
							fysState.expanded[ key ] = open ? -1 : index;
						}
						fysRerender();
					},
				},
				fysEl( 'span', { class: 'fys-tablistsync-tile-label' }, t.label ),
				fysEl( 'span', { class: 'fys-tablistsync-tile-count' }, String( t.count ) ),
				fysEl( 'span', { class: 'fys-tablistsync-tile-chevron', 'aria-hidden': 'true' }, '›' )
		);
		if ( t.menu ) {
			fysMenuRegister( tileBtn, t.menu );
		}
		list.append( tileBtn );
		if ( open ) {
			const body = t.body();
			body.id = bodyId;
			list.append( body );
		}
	} );
	return list;
}

function fysRenderWorkspaces( id, device ) {
	const { arbeitsbereiche, icons } = device.content;
	if ( ! arbeitsbereiche.length ) {
		return fysEl( 'p', { class: 'fys-tablistsync-hint' }, fysEmptyText( 'popupNoTabs' ) );
	}
	return fysRenderTiles(
		`${ id }|tabs`,
		arbeitsbereiche.map( ( ws, wi ) => ( {
			label: fysTileLabel( ws ),
			named: Boolean( ws.name ),
			count: ws.tabs.length,
			menu: fysGroupMenu( `${ device.head.name } – ${ ws.name || fysT( 'popupWindowN', [ String( ws.fenster ) ] ) }`, ws.tabs ),
			body: () => fysEl( 'ul', { class: 'fys-tablistsync-entries' }, ws.tabs.map( ( t, ti ) => fysRenderEntry( t, icons, { kind: 'tab', device: id, ref: `${ wi }/${ ti }` } ) ) ),
		} ) )
	);
}

/**
 * Bookmark folder content: subfolders first (collapsed, toggle), then bookmarks; empty folders hidden.
 *
 * @param {string} id    Device id.
 * @param {Array}  nodes Folder entries.
 * @param {Object} icons Icons of the device file.
 * @param {string} path  Index path of the folder ("0/3").
 */
function fysRenderBookmarkList( id, nodes, icons, path ) {
	const ul = fysEl( 'ul', { class: 'fys-tablistsync-entries' + ( path.includes( '/' ) ? ' is-nested' : '' ) } );
	const indexed = nodes.map( ( node, i ) => ( { node, ref: `${ path }/${ i }` } ) );
	for ( const { node, ref } of indexed.filter( ( e ) => e.node.eintraege ) ) {
		const count = fysCountBookmarks( node.eintraege );
		if ( ! count ) {
			continue;
		}
		const key = `${ id }|${ node.id || ref }`;
		const searching = fysState.terms.length > 0;
		const open = searching ? ! fysState.searchClosed.has( key ) : fysState.openFolders.has( key );
		const li = fysEl(
			'li',
			{ class: 'fys-tablistsync-folder-item' },
			fysEl(
				'button',
				{
					type: 'button',
					class: 'fys-tablistsync-folder' + ( open ? ' is-open' : '' ),
					'aria-expanded': open ? 'true' : 'false',
					title: node.ordner,
					'data-fys-kind': 'folder',
					'data-fys-device': id,
					'data-fys-ref': ref,
					onclick: () => {
						if ( searching ) {
							fysToggleSet( fysState.searchClosed, key, open );
						} else {
							fysToggleSet( fysState.openFolders, key, ! open );
						}
						fysRerender();
					},
				},
				fysEl( 'span', { class: 'fys-tablistsync-folder-chevron', 'aria-hidden': 'true' }, '›' ),
				fysEl( 'span', { class: 'fys-tablistsync-folder-label' }, fysHighlight( node.ordner || '–' ) ),
				fysEl( 'span', { class: 'fys-tablistsync-tile-count' }, String( count ) )
			),
			open ? fysRenderBookmarkList( id, node.eintraege, icons, ref ) : null
		);
		fysMenuRegister( li.querySelector( '.fys-tablistsync-folder' ), { group: true, label: node.ordner || '–', items: () => fysBookmarkLinks( node ), nodes: () => [ fysBookmarkToImport( node ) ] } );
		fysEntryHook( li, { kind: 'folder', device: id, ref, item: node } );
		ul.append( li );
	}
	for ( const { node, ref } of indexed.filter( ( e ) => ! e.node.eintraege ) ) {
		ul.append( fysRenderEntry( node, icons, { kind: 'bookmark', device: id, ref } ) );
	}
	return ul;
}

function fysRenderBookmarks( id, device ) {
	const { lesezeichen, icons } = device.content;
	const roots = ( lesezeichen || [] ).map( ( folder, i ) => ( { folder, i, count: fysCountBookmarks( folder.eintraege ) } ) ).filter( ( r ) => r.count );
	if ( ! roots.length ) {
		return fysEl( 'p', { class: 'fys-tablistsync-hint' }, fysEmptyText( 'popupNoBookmarks' ) );
	}
	return fysRenderTiles(
		`${ id }|bookmarks`,
		roots.map( ( r ) => ( {
			label: r.folder.ordner || '–',
			named: true,
			count: r.count,
			menu: { group: true, label: r.folder.ordner || '–', items: () => fysBookmarkLinks( r.folder ), nodes: () => [ fysBookmarkToImport( r.folder ) ] },
			body: () => fysRenderBookmarkList( id, r.folder.eintraege, icons, String( r.i ) ),
		} ) )
	);
}

/**
 * Views below the device tabs. Filter "fys_tablistsync_popup_views" may add, remove or reorder them;
 * a view is { id, kind (value of "inhalt"), label, count, render( deviceId, source ), source? (default: the device) }.
 */
async function fysViewsFor( id, device ) {
	const content = device.content;
	const history = fysState.historyShown.devices[ id ] && fysState.historyShown.devices[ id ].head ? fysState.historyShown.devices[ id ] : null;
	const views = [
		{
			id: 'tabs',
			kind: 'tabs',
			label: fysT( 'popupViewTabs' ),
			count: content ? content.arbeitsbereiche.reduce( ( n, ws ) => n + ws.tabs.length, 0 ) : null,
			render: fysRenderWorkspaces,
			missing: 'popupNoTabsTransferred',
		},
		{
			id: 'bookmarks',
			kind: 'lesezeichen',
			label: fysT( 'popupViewBookmarks' ),
			count: content && content.lesezeichen ? fysCountBookmarks( content.lesezeichen ) : null,
			render: fysRenderBookmarks,
			missing: 'popupNoBookmarksTransferred',
		},
		{
			id: 'history',
			kind: 'verlauf',
			label: fysT( 'popupViewHistory' ),
			count: history && history.content ? history.content.verlauf.length : null,
			render: fysRenderHistory,
			missing: 'popupNoHistoryTransferred',
			source: history,
		},
	];
	const filtered = await hooks.applyFilters( 'fys_tablistsync_popup_views', views, id, device );
	// The history lives in a file of its own: available if that file exists.
	const kinds = [ ...( ( device.head && device.head.inhalt ) || [ 'tabs' ] ), ...( history ? [ 'verlauf' ] : [] ) ];
	return filtered.map( ( v ) => ( { ...v, available: ! v.kind || kinds.includes( v.kind ) } ) );
}

function fysRenderViews( views, current ) {
	$views.replaceChildren(
		...views.map( ( v ) =>
			fysEl(
				'button',
				{
					type: 'button',
					role: 'tab',
					'aria-selected': v.id === current.id ? 'true' : 'false',
					class: 'fys-tablistsync-view' + ( v.id === current.id ? ' is-selected' : '' ) + ( v.available ? '' : ' is-unavailable' ),
					'data-fys-view': v.id,
					onclick: () => {
						fysState.view = v.id;
						fysState.viewClickedOn = fysState.selected;
						fysSavePopupState();
						fysRender();
					},
				},
				v.label,
				v.available && v.count !== null ? fysEl( 'span', { class: 'fys-tablistsync-view-count' }, String( v.count ) ) : null
			)
		)
	);
}

function fysSavePopupState() {
	fysSetLocal( KEYS.popupState, { selected: fysState.selected, view: fysState.view } );
}

async function fysRenderPanel( id, device ) {
	$panel.replaceChildren();
	const head = device.head;
	const views = await fysViewsFor( id, device );
	// The remembered view applies to all devices; a device that does not transfer it shows the next available one.
	// A view clicked on this very device is shown even if the device does not transfer it (with a hint).
	const chosen = views.find( ( v ) => v.id === fysState.view );
	const current = ( fysState.viewClickedOn === id && chosen ) || views.find( ( v ) => v.id === fysState.view && v.available ) || views.find( ( v ) => v.available ) || chosen || views[ 0 ];
	fysRenderViews( views, current );

	const source = current && current.source ? current.source : device;
	if ( current && ! current.available ) {
		$panel.append( fysEl( 'p', { class: 'fys-tablistsync-hint' }, fysT( current.missing || 'popupNoTabs' ) ) );
	} else if ( source.status === 'locked' ) {
		$panel.append( fysEl( 'p', { class: 'fys-tablistsync-hint' }, fysT( 'popupLocked' ) ) );
	} else if ( source.status === 'unencrypted' ) {
		$panel.append( fysEl( 'p', { class: 'fys-tablistsync-hint' }, fysT( 'popupUnencrypted' ) ) );
	} else if ( source.status === 'decrypt_failed' ) {
		$panel.append( fysEl( 'p', { class: 'fys-tablistsync-hint is-error' }, fysT( 'popupDecryptFailed' ) ) );
	} else if ( ! source.content ) {
		$panel.append( fysEl( 'p', { class: 'fys-tablistsync-hint is-error' }, fysErrorText( source.error || { code: 'invalid_file' } ) ) );
	} else if ( ! current ) {
		$panel.append( fysEl( 'p', { class: 'fys-tablistsync-hint' }, fysT( 'popupNoTabs' ) ) );
	} else {
		$panel.append( current.render( id, source ) );
	}

	const stand = source && source.head ? source.head.aktualisiert : head.aktualisiert;
	const meta = [ fysT( 'popupUpdated', [ fysFormatTime( stand ) ] ), head.browser, head.system ].filter( Boolean ).join( ' · ' );
	const footer = fysEl( 'footer', { class: 'fys-tablistsync-foot' }, fysEl( 'span', {}, meta ) );
	if ( fysIsInactive( device ) ) {
		footer.append(
			fysEl( 'span', { class: 'fys-tablistsync-inactive' }, fysT( 'popupInactive', [ String( fysDaysSince( head.aktualisiert ) ) ] ) ),
			fysEl(
				'button',
				{
					type: 'button',
					class: 'fys-tablistsync-linkbtn',
					onclick: async () => {
						if ( window.confirm( fysT( 'popupRemoveConfirm', [ head.name ] ) ) ) {
							try {
								await fysSend( 'fys_tablistsync_remove_device', { id } );
							} catch ( err ) {
								fysShowNotice( fysErrorText( err ), true );
							}
						}
					},
				},
				fysT( 'popupRemove' )
			)
		);
	}
	$panel.append( footer );
}

function fysShowNotice( text, isError, action ) {
	$notice.replaceChildren( fysEl( 'p', { class: 'fys-tablistsync-notice' + ( isError ? ' is-error' : '' ) }, text, action || null ) );
}

/**
 * Fit the list to the popup: the browser limits the popup to the space of a small browser window.
 * Then only the list scrolls (header, device tabs and views stay visible), never the whole popup.
 */
/**
 * Lay out the device tabs: the active tab shows its full name, but takes at most a third of the row
 * while other tabs need the room; free space (all tabs fit) is used as it is.
 * Names that still do not fit fade out towards the end of their tab (class is-clipped, see style.css).
 */
function fysLayoutDevices() {
	const tabs = [ ...$devices.querySelectorAll( '.fys-tablistsync-device' ) ];
	const active = tabs.find( ( t ) => t.classList.contains( 'is-selected' ) );
	tabs.forEach( ( t ) => {
		t.style.maxWidth = '';
	} );
	if ( active && tabs.length > 1 ) {
		const css = getComputedStyle( $devices );
		const row = $devices.clientWidth - parseFloat( css.paddingLeft ) - parseFloat( css.paddingRight );
		const gap = parseFloat( css.columnGap ) || 0;
		const natural = ( t ) => {
			const name = t.querySelector( '.fys-tablistsync-device-name' );
			const pad = parseFloat( getComputedStyle( t ).paddingLeft ) + parseFloat( getComputedStyle( t ).paddingRight );
			const badge = t.querySelector( '.fys-tablistsync-device-hits' );
			const extra = badge ? Math.ceil( badge.getBoundingClientRect().width ) + 6 : 0;
			return Math.min( name.scrollWidth + pad + extra, t === active ? Infinity : parseFloat( getComputedStyle( t ).maxWidth ) || Infinity );
		};
		const others = tabs.filter( ( t ) => t !== active ).reduce( ( sum, t ) => sum + natural( t ), 0 ) + gap * ( tabs.length - 1 );
		const own = natural( active );
		if ( own + others > row ) {
			active.style.maxWidth = Math.ceil( Math.min( own, Math.max( row / 3, row - others ) ) ) + 1 + 'px';
		}
	}
	for ( const btn of tabs ) {
		const name = btn.querySelector( '.fys-tablistsync-device-name' );
		btn.classList.toggle( 'is-clipped', Boolean( name ) && name.scrollWidth > name.clientWidth + 1 );
	}
}

function fysFitHeight() {
	fysLayoutDevices();
	$panel.style.maxHeight = '';
	const overflow = document.documentElement.scrollHeight - window.innerHeight;
	if ( overflow > 0 ) {
		$panel.style.maxHeight = Math.max( FYS_MIN_LIST_HEIGHT, $panel.clientHeight - overflow ) + 'px';
	}
}

let fysFitFrame = 0;
window.addEventListener( 'resize', () => {
	cancelAnimationFrame( fysFitFrame );
	fysFitFrame = requestAnimationFrame( fysFitHeight );
} );

let fysRenderQueue = Promise.resolve();

/** Renders one after another, so overlapping triggers never mix their output. */
function fysRender() {
	fysRenderQueue = fysRenderQueue.then( fysRenderNow, fysRenderNow ).then( fysFitHeight );
	return fysRenderQueue;
}

async function fysRenderNow() {
	const cache = await fysGetLocal( KEYS.cache, { devices: {} } );
	const connection = await fysGetLocal( KEYS.connection, null );
	$notice.replaceChildren();
	$devices.replaceChildren();
	$views.replaceChildren();
	$panel.replaceChildren();

	if ( ! connection ) {
		fysShowNotice(
			fysT( 'popupNotConnected' ),
			false,
			fysEl( 'button', { type: 'button', class: 'fys-tablistsync-button', onclick: () => api.runtime.openOptionsPage() }, fysT( 'popupSetup' ) )
		);
		return;
	}
	if ( cache.error ) {
		fysShowNotice( fysT( 'popupOffline', [ fysErrorText( cache.error ) ] ), true );
	}

	fysState.history = await fysGetLocal( KEYS.historyCache, { devices: {} } );
	fysState.historyShown = {
		...fysState.history,
		devices: Object.fromEntries( Object.entries( fysState.history.devices || {} ).map( ( [ hid, h ] ) => [ hid, fysFilterHistory( h ) ] ) ),
	};
	const devices = ( await hooks.applyFilters( 'fys_tablistsync_popup_devices', fysSortedDevices( cache, fysState.history ) ) ).map( ( [ did, d ] ) => [ did, fysFilterDevice( d ) ] );
	if ( ! devices.length ) {
		$panel.append( fysEl( 'p', { class: 'fys-tablistsync-hint' }, fysT( cache.checkedAt ? 'popupNoDevices' : 'popupLoading' ) ) );
		return;
	}
	if ( ! devices.some( ( [ id ] ) => id === fysState.selected ) ) {
		fysState.selected = devices[ 0 ][ 0 ];
	}

	for ( const [ id, device ] of devices ) {
		const selected = id === fysState.selected;
		const hits = fysHits( device, fysState.historyShown.devices[ id ] );
		$devices.append(
			fysEl(
				'button',
				{
					type: 'button',
					role: 'tab',
					'aria-selected': selected ? 'true' : 'false',
					class: 'fys-tablistsync-device' + ( selected ? ' is-selected' : '' ) + ( fysIsInactive( device ) ? ' is-inactive' : '' ) + ( hits === 0 ? ' is-nohits' : '' ),
					title: `${ device.head.name } · ${ fysFormatTime( device.head.aktualisiert ) }`,
					onclick: () => {
						fysState.selected = id;
						fysState.viewClickedOn = null;
						fysSavePopupState();
						fysRender();
					},
				},
				fysEl( 'span', { class: 'fys-tablistsync-device-name' }, device.head.name ),
				hits !== null ? fysEl( 'span', { class: 'fys-tablistsync-device-hits' }, String( hits ) ) : null
			)
		);
	}
	const current = devices.find( ( [ id ] ) => id === fysState.selected );
	await fysRenderPanel( current[ 0 ], current[ 1 ] );
}

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

document.getElementById( 'fys-tablistsync-settings' ).addEventListener( 'click', () => api.runtime.openOptionsPage() );

let fysNoticeTimer = 0;
fysMenuInit( $panel, ( text, isError, autoHide ) => {
	fysShowNotice( text, isError );
	clearTimeout( fysNoticeTimer );
	if ( autoHide ) {
		fysNoticeTimer = setTimeout( () => $notice.replaceChildren(), 4000 );
	}
	fysFitHeight();
} );

/* Search row: the magnifier toggles it; Esc closes it; Ctrl+F opens it. Closing clears the search. */
const $searchBtn = document.getElementById( 'fys-tablistsync-search-toggle' );
const $searchRow = document.getElementById( 'fys-tablistsync-search' );
const $searchInput = document.getElementById( 'fys-tablistsync-search-input' );

function fysSetSearch( open ) {
	fysState.searchOpen = open;
	$searchRow.hidden = ! open;
	$searchBtn.setAttribute( 'aria-pressed', open ? 'true' : 'false' );
	$searchBtn.classList.toggle( 'is-active', open );
	if ( open ) {
		$searchInput.focus();
		$searchInput.select();
		fysFitHeight();
		return;
	}
	const had = fysState.terms.length > 0;
	$searchInput.value = '';
	fysState.terms = [];
	fysState.searchClosed.clear();
	if ( had ) {
		fysRerender();
	} else {
		fysFitHeight();
	}
}

$searchBtn.addEventListener( 'click', () => fysSetSearch( ! fysState.searchOpen ) );
$searchInput.addEventListener( 'input', () => {
	fysState.terms = $searchInput.value.toLocaleLowerCase().split( /\s+/ ).filter( Boolean );
	fysState.searchClosed.clear();
	$panel.scrollTop = 0;
	fysRender();
} );
document.addEventListener( 'keydown', ( e ) => {
	if ( ( e.ctrlKey || e.metaKey ) && e.key.toLowerCase() === 'f' ) {
		e.preventDefault();
		fysSetSearch( true );
	} else if ( e.key === 'Escape' && fysState.searchOpen ) {
		e.preventDefault();
		fysSetSearch( false );
	}
} );

/** "Sync now": upload the own list and load the others' (forced); the storage listener re-renders. */
const $sync = document.getElementById( 'fys-tablistsync-sync' );
$sync.addEventListener( 'click', async () => {
	if ( $sync.classList.contains( 'is-busy' ) ) {
		return;
	}
	$sync.classList.add( 'is-busy' );
	$sync.setAttribute( 'aria-busy', 'true' );
	try {
		const result = await fysSend( 'fys_tablistsync_sync_now' );
		if ( result && result.errors && result.errors.length ) {
			fysShowNotice( fysErrorText( result.errors[ 0 ] ), true );
		}
	} catch ( err ) {
		fysShowNotice( fysErrorText( err ), true );
	} finally {
		$sync.classList.remove( 'is-busy' );
		$sync.removeAttribute( 'aria-busy' );
	}
} );

api.storage.onChanged.addListener( ( changes, area ) => {
	if ( area === 'local' && ( changes[ KEYS.cache ] || changes[ KEYS.historyCache ] || changes[ KEYS.connection ] ) ) {
		const scroll = $panel.scrollTop;
		fysRender().then( () => {
			$panel.scrollTop = scroll;
		} );
	}
} );

( async () => {
	fysApplyI18n();
	document.getElementById( 'fys-tablistsync-settings' ).setAttribute( 'aria-label', fysT( 'popupSettings' ) );
	$sync.setAttribute( 'aria-label', fysT( 'popupSyncNow' ) );
	$searchBtn.setAttribute( 'aria-label', fysT( 'popupSearch' ) );
	fysState.settings = await fysGetSettings();
	fysApplyTheme( fysState.settings.appearance );
	const saved = await fysGetLocal( KEYS.popupState, {} );
	fysState.selected = saved.selected || null;
	fysState.view = saved.view || 'tabs';
	await fysRender();
	// Quietly look for newer lists; the storage listener re-renders on changes.
	fysSend( 'fys_tablistsync_refresh' ).catch( () => {} );
} )();
