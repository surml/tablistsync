/**
 * Context menu of the popup: open (tab, background tab, new window, private window), copy, import.
 * Drawn inside the popup (the browser's own context menu cannot tell which list entry was clicked).
 *
 * A menu target is registered per rendered element:
 *   { label, count, items: () => [ { titel, url } ], nodes: () => [ import nodes ] }
 * Import node: { folder: true, title, children: [] } or { title, url }.
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysTablistsyncApi as api, fysIsBookmarkTrash, fysIsOpenableUrl } from '../core/browser.js';
import { fysTablistsyncHooks as hooks } from '../core/hooks.js';
import { fysGetLocal, FYS_TABLISTSYNC_KEYS as KEYS } from '../core/settings.js';
import { fysEl, fysErrorText, fysSend, fysT } from './common.js';

const fysTargets = new WeakMap();
let fysNotice = () => {};
let fysMenu = null;

/** Attach a menu target to an element (entry, folder, tile). */
export function fysMenuRegister( el, target ) {
	fysTargets.set( el, target );
	el.setAttribute( 'data-fys-menu', '' );
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Bookmark node of the device file → import node. */
export function fysBookmarkToImport( node ) {
	return node.eintraege
		? { folder: true, title: node.ordner || '', children: node.eintraege.map( fysBookmarkToImport ) }
		: { title: node.titel, url: node.url };
}

/** All links of a bookmark node (folder → recursively). */
export function fysBookmarkLinks( node ) {
	return node.eintraege ? node.eintraege.flatMap( fysBookmarkLinks ) : [ { titel: node.titel, url: node.url } ];
}

function fysMdEscape( s ) {
	return String( s ).replace( /([\\[\]])/g, '\\$1' );
}

/** Clipboard text in the chosen format. */
export function fysCopyText( items, format ) {
	const list = items.length > 1;
	return items
		.map( ( i ) => {
			if ( format === 'links' ) {
				return i.url;
			}
			if ( format === 'md' ) {
				return ( list ? '- ' : '' ) + `[${ fysMdEscape( i.titel || i.url ) }](${ String( i.url ).replace( /\)/g, '%29' ).replace( /\s/g, '%20' ) })`;
			}
			return `${ i.titel || i.url } – ${ i.url }`;
		} )
		.join( '\n' );
}

async function fysCopy( text ) {
	try {
		await navigator.clipboard.writeText( text );
	} catch ( e ) {
		const area = fysEl( 'textarea', { style: 'position:fixed;opacity:0' } );
		area.value = text;
		document.body.append( area );
		area.select();
		document.execCommand( 'copy' );
		area.remove();
	}
}

/* ------------------------------------------------------------------ */
/* Dialogs (inside the popup)                                          */
/* ------------------------------------------------------------------ */

function fysDialog( { title, body, okLabel, onOk } ) {
	return new Promise( ( resolve ) => {
		const close = ( value ) => {
			overlay.remove();
			document.body.classList.remove( 'has-dialog' );
			document.removeEventListener( 'keydown', onKey, true );
			resolve( value );
		};
		const onKey = ( e ) => {
			if ( e.key === 'Escape' ) {
				e.preventDefault();
				e.stopPropagation();
				close( null );
			}
		};
		const ok = fysEl( 'button', { type: 'button', class: 'fys-tablistsync-button is-primary', 'data-fys-dialog': 'ok' }, okLabel );
		ok.addEventListener( 'click', async () => close( onOk ? await onOk() : true ) );
		const cancel = fysEl( 'button', { type: 'button', class: 'fys-tablistsync-button', 'data-fys-dialog': 'cancel', onclick: () => close( null ) }, fysT( 'dlgCancel' ) );
		const box = fysEl(
			'div',
			{ class: 'fys-tablistsync-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
			fysEl( 'p', { class: 'fys-tablistsync-dialog-title' }, title ),
			body || null,
			fysEl( 'div', { class: 'fys-tablistsync-actions' }, ok, cancel )
		);
		const overlay = fysEl( 'div', { class: 'fys-tablistsync-overlay' }, box );
		overlay.addEventListener( 'mousedown', ( e ) => {
			if ( e.target === overlay ) {
				close( null );
			}
		} );
		document.body.classList.add( 'has-dialog' );
		document.body.append( overlay );
		document.addEventListener( 'keydown', onKey, true );
		ok.focus();
	} );
}

/** Ask before opening more than one tab. */
async function fysConfirmMany( count ) {
	if ( count < 2 ) {
		return true;
	}
	return Boolean( await fysDialog( { title: fysT( 'dlgOpenConfirm', [ String( count ) ] ), okLabel: fysT( 'dlgOpen' ) } ) );
}

/**
 * Folder picker over the own bookmarks; the last target is preselected.
 *
 * @return {Promise<string|null>} Folder id or null.
 */
async function fysPickFolder( what ) {
	const roots = await api.fysBookmarkRoots();
	const last = await fysGetLocal( KEYS.importTarget, null );
	let selected = null;
	const open = new Set();
	// Expand the path to the last target.
	const pathTo = ( nodes, id, trail = [] ) => {
		for ( const n of nodes || [] ) {
			if ( n.url ) {
				continue;
			}
			if ( n.id === id ) {
				return [ ...trail, n.id ];
			}
			const found = pathTo( n.children, id, [ ...trail, n.id ] );
			if ( found ) {
				return found;
			}
		}
		return null;
	};
	const lastPath = last ? pathTo( roots, last ) : null;
	if ( lastPath ) {
		lastPath.slice( 0, -1 ).forEach( ( id ) => open.add( id ) );
		selected = last;
	} else if ( roots[ 0 ] ) {
		selected = roots[ 0 ].id;
	}
	const tree = fysEl( 'div', { class: 'fys-tablistsync-picker', role: 'tree' } );
	const draw = () => {
		const build = ( nodes, depth ) => {
			const ul = fysEl( 'ul', { role: 'group' } );
			for ( const n of nodes ) {
				if ( n.url || fysIsBookmarkTrash( n, depth ) ) {
					continue;
				}
				const sub = ( n.children || [] ).filter( ( c ) => ! c.url );
				const isOpen = open.has( n.id );
				ul.append(
					fysEl(
						'li',
						{ role: 'treeitem', 'aria-expanded': sub.length ? String( isOpen ) : null },
						fysEl(
							'div',
							{ class: 'fys-tablistsync-picker-row' + ( n.id === selected ? ' is-selected' : '' ) },
							fysEl(
								'button',
								{
									type: 'button',
									class: 'fys-tablistsync-picker-toggle' + ( isOpen ? ' is-open' : '' ),
									'aria-label': n.title,
									tabindex: '-1',
									style: sub.length ? null : 'visibility:hidden',
									onclick: () => {
										if ( isOpen ) {
											open.delete( n.id );
										} else {
											open.add( n.id );
										}
										draw();
									},
								},
								'›'
							),
							fysEl(
								'button',
								{
									type: 'button',
									class: 'fys-tablistsync-picker-name',
									'data-fys-folder': n.id,
									'aria-selected': n.id === selected ? 'true' : 'false',
									onclick: () => {
										selected = n.id;
										draw();
									},
									ondblclick: () => {
										open.add( n.id );
										draw();
									},
								},
								n.title || '–'
							)
						),
						isOpen && sub.length ? build( sub, depth + 1 ) : null
					)
				);
			}
			return ul;
		};
		const scroll = tree.scrollTop;
		tree.replaceChildren( build( roots, 1 ) );
		tree.scrollTop = scroll;
	};
	draw();
	const body = fysEl( 'div', {}, fysEl( 'p', { class: 'fys-tablistsync-dialog-what' }, what ), tree );
	return fysDialog( { title: fysT( 'dlgImportTitle' ), body, okLabel: fysT( 'dlgImport' ), onOk: async () => selected } );
}

/* ------------------------------------------------------------------ */
/* Menu                                                                */
/* ------------------------------------------------------------------ */

export function fysCloseMenu() {
	if ( fysMenu ) {
		fysMenu.remove();
		fysMenu = null;
	}
}

async function fysOpenUrls( items, mode ) {
	const urls = items.map( ( i ) => i.url ).filter( fysIsOpenableUrl );
	if ( ! urls.length || ! ( await fysConfirmMany( urls.length ) ) ) {
		return;
	}
	try {
		const pending = fysSend( 'fys_tablistsync_open', { urls, mode } );
		if ( mode !== 'background' ) {
			// The browser closes the popup when the new tab/window gets the focus; the worker finishes the job.
			await pending;
			window.close();
			return;
		}
		await pending;
	} catch ( err ) {
		fysNotice( fysErrorText( err ), true );
	}
}

async function fysImport( target ) {
	const folderId = await fysPickFolder( target.label );
	if ( ! folderId ) {
		return;
	}
	try {
		const stats = await fysSend( 'fys_tablistsync_import', { parentId: folderId, nodes: target.nodes() } );
		fysNotice( fysT( 'importDone', [ String( stats.imported ), String( stats.skipped ), String( stats.renamed ) ] ), false, true );
	} catch ( err ) {
		fysNotice( fysErrorText( err ), true );
	}
}

/** Menu entries for a target; filter "fys_tablistsync_menu_items" may add or remove entries. */
async function fysMenuItems( target ) {
	const items = target.items();
	const n = items.length;
	const many = target.group;
	const label = ( one, all ) => ( many ? fysT( all, [ String( n ) ] ) : fysT( one ) );
	const list = [
		{ id: 'open', label: label( 'menuOpenTab', 'menuOpenTabs' ), run: () => fysOpenUrls( items, 'foreground' ) },
		{ id: 'open-background', label: label( 'menuOpenBackground', 'menuOpenBackgroundAll' ), run: () => fysOpenUrls( items, 'background' ) },
		{ id: 'open-window', label: label( 'menuOpenWindow', 'menuOpenWindowAll' ), run: () => fysOpenUrls( items, 'window' ) },
		{ id: 'open-private', label: label( 'menuOpenPrivate', 'menuOpenPrivateAll' ), run: () => fysOpenUrls( items, 'incognito' ) },
		{ separator: true },
		{ id: 'copy-links', label: label( 'menuCopyLink', 'menuCopyLinks' ), run: () => fysCopyAndTell( items, 'links' ) },
		{ id: 'copy-text', label: fysT( many ? 'menuCopyTextAll' : 'menuCopyText' ), run: () => fysCopyAndTell( items, 'text' ) },
		{ id: 'copy-md', label: fysT( many ? 'menuCopyMdAll' : 'menuCopyMd' ), run: () => fysCopyAndTell( items, 'md' ) },
		{ separator: true },
		{ id: 'import', label: fysT( 'menuImport' ), run: () => fysImport( target ) },
	];
	return hooks.applyFilters( 'fys_tablistsync_menu_items', list, target );
}

async function fysCopyAndTell( items, format ) {
	await fysCopy( fysCopyText( items, format ) );
	fysNotice( fysT( 'copied' ), false, true );
}

async function fysShowMenu( target, x, y ) {
	fysCloseMenu();
	const entries = await fysMenuItems( target );
	const menu = fysEl( 'div', { class: 'fys-tablistsync-menu', role: 'menu' } );
	for ( const entry of entries ) {
		if ( entry.separator ) {
			menu.append( fysEl( 'div', { class: 'fys-tablistsync-menu-sep', role: 'separator' } ) );
			continue;
		}
		menu.append(
			fysEl(
				'button',
				{
					type: 'button',
					role: 'menuitem',
					class: 'fys-tablistsync-menu-item',
					'data-fys-action': entry.id,
					onclick: () => {
						fysCloseMenu();
						entry.run();
					},
				},
				entry.label
			)
		);
	}
	document.body.append( menu );
	fysMenu = menu;
	const r = menu.getBoundingClientRect();
	menu.style.left = Math.max( 4, Math.min( x, window.innerWidth - r.width - 4 ) ) + 'px';
	menu.style.top = Math.max( 4, Math.min( y, window.innerHeight - r.height - 4 ) ) + 'px';
	const buttons = [ ...menu.querySelectorAll( 'button' ) ];
	buttons[ 0 ].focus();
	menu.addEventListener( 'keydown', ( e ) => {
		const i = buttons.indexOf( document.activeElement );
		if ( e.key === 'ArrowDown' || e.key === 'ArrowUp' ) {
			e.preventDefault();
			buttons[ ( i + ( e.key === 'ArrowDown' ? 1 : -1 ) + buttons.length ) % buttons.length ].focus();
		} else if ( e.key === 'Escape' ) {
			e.preventDefault();
			e.stopPropagation();
			fysCloseMenu();
		}
	} );
}

/**
 * Wire the menu to a container.
 *
 * @param {HTMLElement} container Element holding the lists.
 * @param {Function}    notice    ( text, isError, autoHide ) => void.
 */
export function fysMenuInit( container, notice ) {
	fysNotice = notice;
	container.addEventListener( 'contextmenu', ( e ) => {
		const el = e.target.closest( '[data-fys-menu]' );
		const target = el && fysTargets.get( el );
		if ( ! target ) {
			return;
		}
		e.preventDefault();
		let x = e.clientX;
		let y = e.clientY;
		if ( ! x && ! y ) {
			const r = el.getBoundingClientRect();
			x = r.left + 16;
			y = r.bottom;
		}
		fysShowMenu( target, x, y );
	} );
	document.addEventListener( 'mousedown', ( e ) => {
		if ( fysMenu && ! fysMenu.contains( e.target ) ) {
			fysCloseMenu();
		}
	} );
	document.addEventListener(
		'keydown',
		( e ) => {
			if ( e.key === 'Escape' && fysMenu ) {
				e.preventDefault();
				e.stopPropagation();
				fysCloseMenu();
			}
		},
		true
	);
	window.addEventListener( 'blur', fysCloseMenu );
	container.addEventListener( 'scroll', fysCloseMenu );
}
