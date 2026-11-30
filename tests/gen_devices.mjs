/**
 * Writes simulated "other device" files into the fake Nextcloud data folder.
 * node tests/gen_devices.mjs DATA_DIR ICON_DIR [BASE_URL]
 * BASE_URL: test pages the browser has visited (for the local icon fallback).
 */
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fysBuildDeviceDoc, fysSerializeDeviceDoc } from '../fys-tablistsync/src/core/device-file.js';
import { fysDeriveRawKey, fysRandomSalt } from '../fys-tablistsync/src/core/crypto.js';

const dir = process.argv[ 2 ] + '/tab-list-sync';
mkdirSync( dir, { recursive: true } );
const icon = ( color ) => 'data:image/png;base64,' + readFileSync( `${ process.argv[ 3 ] }/icon-${ color }.png` ).toString( 'base64' );

const laptopTabs = [
	{ url: 'https://verein.example.org/', title: 'Republikanischer Club – Neues Österreich', pinned: true, ws: '111', icon: icon( 'blue' ) },
	{ url: 'https://verein.example.org/veranstaltungen/', title: 'Veranstaltungen', pinned: false, ws: '111', icon: icon( 'blue' ) },
	{ url: 'https://developer.wordpress.org/reference/functions/add_filter/', title: 'add_filter() – Function | Developer.WordPress.org', pinned: false, ws: '111', icon: icon( 'green' ) },
	{ url: 'https://docs.nextcloud.com/server/latest/developer_manual/client_apis/LoginFlow/index.html', title: 'Login Flow — Nextcloud latest Developer Manual', pinned: false, ws: '222', icon: null },
	{ url: 'https://vivaldi.com/blog/', title: 'Vivaldi Blog', pinned: false, ws: '222', icon: null },
	{ url: 'https://www.orf.at/', title: 'news.ORF.at', pinned: false, ws: '222', icon: null },
	{ url: 'https://de.wikipedia.org/wiki/WebDAV', title: 'WebDAV – Wikipedia', pinned: false, ws: '222', icon: null },
	{ url: 'https://furiosys.at/', title: 'furioSys – IT-Service & WebDesign', pinned: false, ws: '333', icon: icon( 'green' ) },
];
const base = process.argv[ 4 ] || 'http://127.0.0.1:8765';
const laptopBookmarks = [
	{ folder: true, title: 'Lesezeichenleiste', id: '1', children: [
		{ url: 'https://verein.example.org/', title: 'Republikanischer Club', id: '20', icon: icon( 'blue' ) },
		{ folder: true, title: 'Kunden', id: '21', children: [
			{ url: 'https://kunde-eins.at/', title: 'Kunde Eins', id: '22', icon: icon( 'green' ) },
			{ folder: true, title: 'Archiv', id: '23', children: [
				{ url: 'https://kunde-alt.at/', title: 'Alter Kunde', id: '24', icon: null },
			] },
		] },
		{ folder: true, title: 'Leerer Ordner', id: '25', children: [] },
		{ url: `${ base }/page/Beta`, title: 'Testseite Beta (Icon lokal)', id: '26', icon: null },
	] },
	{ folder: true, title: 'Weitere Lesezeichen', id: '2', children: [
		{ url: 'https://developer.wordpress.org/', title: 'WordPress Developer', id: '30', icon: icon( 'green' ) },
	] },
	{ folder: true, title: 'Mobile Lesezeichen', id: '3', children: [] },
];
const laptop = fysBuildDeviceDoc( { name: 'Laptop', id: 'b-laptop', browser: 'Vivaldi', system: 'Linux' }, laptopTabs, { 111: 'Verein' }, new Date(), { kinds: [ 'tabs', 'lesezeichen' ], bookmarks: laptopBookmarks } );
writeFileSync( `${ dir }/b-laptop.json`, await fysSerializeDeviceDoc( laptop, null ) );

const salt = fysRandomSalt();
const rawKey = await fysDeriveRawKey( 'gemeinsame passphrase', salt );
const work = fysBuildDeviceDoc( { name: 'Arbeits-PC', id: 'c-work', browser: 'Vivaldi', system: 'Windows' }, [
	{ url: 'https://penpot.app/', title: 'Penpot – Notariat Entwurf', pinned: false, ws: null, icon: null },
	{ url: 'https://example.org/geheim', title: 'Vertrauliche Seite', pinned: false, ws: null, icon: null },
], {}, new Date(), { kinds: [ 'tabs', 'lesezeichen' ], bookmarks: [
	{ folder: true, title: 'Lesezeichenleiste', id: '1', children: [ { url: 'https://example.org/geheim-lesezeichen', title: 'Geheimes Lesezeichen', id: '9', icon: null } ] },
] } );
writeFileSync( `${ dir }/c-work.json`, await fysSerializeDeviceDoc( work, { rawKey, salt } ) );

const old = fysBuildDeviceDoc( { name: 'Alter Rechner', id: 'd-old', browser: 'Chrome', system: 'Windows' }, [
	{ url: 'https://example.com/', title: 'Example Domain', pinned: false, ws: null, icon: null },
], {}, new Date( Date.now() - 10 * 86400000 ) );
writeFileSync( `${ dir }/d-old.json`, await fysSerializeDeviceDoc( old, null ) );

// Device that shares bookmarks only.
const bmOnly = fysBuildDeviceDoc( { name: 'Lesezeichen-PC', id: 'e-bm', browser: 'Chrome', system: 'macOS' }, [], {}, new Date(), { kinds: [ 'lesezeichen' ], bookmarks: [
	{ folder: true, title: 'Bookmarks Bar', id: '1', children: [ { url: 'https://nur-lesezeichen.at/', title: 'Nur Lesezeichen', id: '5', icon: null } ] },
] } );
writeFileSync( `${ dir }/e-bm.json`, await fysSerializeDeviceDoc( bmOnly, null ) );

// Device still on 1.2.1: no "inhalt", no "lesezeichen".
const v121 = fysBuildDeviceDoc( { name: 'Wohnzimmer', id: 'f-v121', browser: 'Vivaldi', system: 'Linux' }, [
	{ url: 'https://orf.at/', title: 'ORF', pinned: false, ws: null, icon: null },
], {} );
delete v121.inhalt;
writeFileSync( `${ dir }/f-v121.json`, await fysSerializeDeviceDoc( v121, null ) );
console.log( 'devices written' );
