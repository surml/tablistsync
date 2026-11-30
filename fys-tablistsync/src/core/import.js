/**
 * Import of remote entries into the own bookmarks.
 *
 * Rules: a folder with the same name (case-insensitive) in the target is reused (merged, at every level);
 * a bookmark with the same address in the same folder is skipped; the same title with another address
 * is renamed automatically ("Titel (2)", "Titel (3)" …).
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysIsOpenableUrl } from './browser.js';

const fysKey = ( s ) => String( s || '' ).trim().toLocaleLowerCase();

/**
 * Next free title among the bookmarks of a folder.
 *
 * @param {string}      title Wanted title.
 * @param {Set<string>} taken Lower-case titles already used by bookmarks in the folder.
 */
export function fysUniqueTitle( title, taken ) {
	if ( ! taken.has( fysKey( title ) ) ) {
		return title;
	}
	for ( let n = 2; ; n++ ) {
		const candidate = `${ title } (${ n })`;
		if ( ! taken.has( fysKey( candidate ) ) ) {
			return candidate;
		}
	}
}

/**
 * Import nodes into a folder of the own bookmarks.
 *
 * @param {object} bookmarks chrome.bookmarks-compatible API (getChildren, create).
 * @param {string} parentId  Target folder id.
 * @param {Array<{folder?: boolean, title: string, url?: string, children?: Array}>} nodes Nodes to import.
 * @param {{imported: number, skipped: number, renamed: number, folders: number}} [stats] Counters.
 * @return {Promise<object>} Counters.
 */
export async function fysImportNodes( bookmarks, parentId, nodes, stats = { imported: 0, skipped: 0, renamed: 0, folders: 0 } ) {
	const children = await bookmarks.getChildren( parentId );
	const folders = new Map( children.filter( ( c ) => ! c.url ).map( ( c ) => [ fysKey( c.title ), c ] ) );
	const urls = new Set( children.filter( ( c ) => c.url ).map( ( c ) => c.url ) );
	const titles = new Set( children.filter( ( c ) => c.url ).map( ( c ) => fysKey( c.title ) ) );

	for ( const node of nodes || [] ) {
		if ( node.folder ) {
			let folder = folders.get( fysKey( node.title ) );
			if ( ! folder ) {
				folder = await bookmarks.create( { parentId, title: node.title || '' } );
				folders.set( fysKey( node.title ), folder );
				stats.folders++;
			}
			await fysImportNodes( bookmarks, folder.id, node.children, stats );
		} else if ( node.url && fysIsOpenableUrl( node.url ) ) {
			if ( urls.has( node.url ) ) {
				stats.skipped++;
				continue;
			}
			const wanted = node.title || node.url;
			const title = fysUniqueTitle( wanted, titles );
			if ( title !== wanted ) {
				stats.renamed++;
			}
			await bookmarks.create( { parentId, title, url: node.url } );
			urls.add( node.url );
			titles.add( fysKey( title ) );
			stats.imported++;
		}
	}
	return stats;
}
