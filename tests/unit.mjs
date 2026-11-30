/**
 * Unit tests – node tests/unit.mjs (no dependencies).
 */
import assert from 'node:assert/strict';
import { fysBuildDeviceDoc, fysParseDeviceFile, fysSerializeDeviceDoc, fysContentHash, fysCountBookmarks, fysSanitizeContent } from '../fys-tablistsync/src/core/device-file.js';
import { fysParseHistoryFile } from '../fys-tablistsync/src/core/history-file.js';
import { fysIsAllowedServerUrl } from '../fys-tablistsync/src/core/settings.js';
import { fysRemoteFiles } from '../fys-tablistsync/src/core/sync.js';
import { fysDeriveRawKey, fysRandomSalt } from '../fys-tablistsync/src/core/crypto.js';
import { fysParsePropfind, fysReadLimited, FysTablistsyncWebdav } from '../fys-tablistsync/src/core/webdav.js';
import { fysNextcloudBase, fysNextcloudPollLogin, fysNextcloudStartLogin, fysNextcloudWebdavUrl } from '../fys-tablistsync/src/core/nextcloud.js';
import { fysIsBookmarkSeparator, fysIsBookmarkTrash, fysIsListableTab, fysIsOpenableUrl, fysWorkspaceIdOf } from '../fys-tablistsync/src/core/browser.js';

const tests = [];
const test = ( name, fn ) => tests.push( { name, fn } );
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const PNG2 = 'data:image/png;base64,AAAA';
const device = { name: 'Büro-PC', id: 'dev-a', browser: 'Vivaldi', system: 'Windows' };
const tabs = [
	{ url: 'https://verein.example.org/', title: 'verein.example.org', pinned: true, ws: '1691949718695', icon: PNG },
	{ url: 'https://verein.example.org/verein', title: 'Verein', pinned: false, ws: '1691949718695', icon: PNG },
	{ url: 'https://verein.example.org/x', title: 'X', pinned: false, ws: null, icon: PNG2 },
	{ url: 'https://furiosys.at/', title: 'furioSys', pinned: false, ws: null, icon: null },
];

test( 'device file: key order, workspaces, icon references', () => {
	const doc = fysBuildDeviceDoc( device, tabs, { 1691949718695: 'Kunden' }, new Date( '2026-11-28T14:05:12.345Z' ) );
	assert.deepEqual( Object.keys( doc ), [ 'geraet', 'format', 'aktualisiert', 'verschluesselt', 'inhalt', 'arbeitsbereiche', 'icons' ] );
	assert.deepEqual( doc.inhalt, [ 'tabs' ] );
	assert.deepEqual( Object.keys( doc.geraet ), [ 'name', 'id', 'browser', 'system' ] );
	assert.deepEqual( Object.keys( doc.arbeitsbereiche[ 0 ].tabs[ 0 ] ), [ 'url', 'titel', 'angeheftet', 'icon' ] );
	assert.equal( doc.aktualisiert, '2026-11-28T14:05:12Z' );
	assert.equal( doc.arbeitsbereiche.length, 2 );
	assert.equal( doc.arbeitsbereiche[ 0 ].name, 'Kunden' );
	assert.equal( doc.arbeitsbereiche[ 1 ].id, null );
	// Same icon once, different icon of same host gets "#2", missing icon → null.
	assert.deepEqual( Object.keys( doc.icons ), [ 'verein.example.org', 'verein.example.org#2' ] );
	assert.equal( doc.arbeitsbereiche[ 1 ].tabs[ 0 ].icon, 'verein.example.org#2' );
	assert.equal( doc.arbeitsbereiche[ 1 ].tabs[ 1 ].icon, null );
} );

test( 'device file: without workspace data → one group per window', () => {
	const doc = fysBuildDeviceDoc( device, [
		{ url: 'https://a.at/', title: 'A', pinned: false, win: 1, ws: null, icon: null },
		{ url: 'https://b.at/', title: 'B', pinned: false, win: 1, ws: null, icon: null },
		{ url: 'https://c.at/', title: 'C', pinned: false, win: 2, ws: null, icon: null },
	], {} );
	assert.equal( doc.arbeitsbereiche.length, 2 );
	assert.deepEqual( Object.keys( doc.arbeitsbereiche[ 0 ] ), [ 'fenster', 'id', 'name', 'tabs' ] );
	assert.deepEqual( doc.arbeitsbereiche.map( ( g ) => [ g.fenster, g.tabs.length ] ), [ [ 1, 2 ], [ 2, 1 ] ] );
} );

test( 'device file: plain roundtrip is readable JSON with URLs', async () => {
	const doc = fysBuildDeviceDoc( device, tabs, {} );
	const text = await fysSerializeDeviceDoc( doc, null );
	assert.ok( text.includes( '"url": "https://furiosys.at/"' ) );
	assert.ok( text.indexOf( '"geraet"' ) < text.indexOf( '"format"' ) );
	const parsed = await fysParseDeviceFile( text, async () => null );
	assert.equal( parsed.status, 'ok' );
	assert.equal( parsed.head.name, 'Büro-PC' );
	assert.equal( parsed.content.arbeitsbereiche[ 1 ].tabs.length, 2 );
} );

test( 'device file: encrypted – head readable, content locked / ok / wrong passphrase', async () => {
	const salt = fysRandomSalt();
	const rawKey = await fysDeriveRawKey( 'gemeinsame passphrase', salt, 600000 );
	const doc = fysBuildDeviceDoc( device, tabs, {} );
	const text = await fysSerializeDeviceDoc( doc, { rawKey, salt } );
	assert.ok( ! text.includes( 'verein.example' ) );
	const json = JSON.parse( text );
	assert.deepEqual( Object.keys( json ), [ 'geraet', 'format', 'aktualisiert', 'verschluesselt', 'inhalt', 'daten' ] );
	assert.equal( json.geraet.name, 'Büro-PC' );
	json.daten.kdf.iterations = 600000;
	const t2 = JSON.stringify( json );
	assert.equal( ( await fysParseDeviceFile( t2, async () => null ) ).status, 'locked' );
	const ok = await fysParseDeviceFile( t2, async ( s, it ) => fysDeriveRawKey( 'gemeinsame passphrase', s, it ) );
	assert.equal( ok.status, 'ok' );
	assert.equal( ok.content.arbeitsbereiche[ 0 ].tabs[ 0 ].url, 'https://verein.example.org/' );
	const bad = await fysParseDeviceFile( t2, async ( s, it ) => fysDeriveRawKey( 'falsche passphrase', s, it ) );
	assert.equal( bad.status, 'decrypt_failed' );
} );

test( 'device file: hostile content is sanitised', async () => {
	const text = JSON.stringify( {
		geraet: { name: 'Evil', id: 'x' },
		format: 'fys-tablistsync/1',
		aktualisiert: '2026-11-28T00:00:00Z',
		verschluesselt: false,
		arbeitsbereiche: [ { id: 1, name: null, tabs: [ { url: 'javascript:alert(1)', titel: '<img onerror=x>', icon: 'a' }, { nourl: true } ] } ],
		icons: { a: 'data:image/svg+xml;base64,PHN2Zz4=' },
	} );
	const p = await fysParseDeviceFile( text, async () => null );
	assert.equal( p.content.arbeitsbereiche[ 0 ].tabs.length, 1 );
	assert.equal( p.content.arbeitsbereiche[ 0 ].tabs[ 0 ].icon, null ); // svg rejected
	assert.equal( fysIsOpenableUrl( p.content.arbeitsbereiche[ 0 ].tabs[ 0 ].url ), false );
	await assert.rejects( fysParseDeviceFile( '{"format":"other"}', async () => null ), ( e ) => e.fysCode === 'invalid_file' );
} );

test( 'content hash ignores the timestamp', async () => {
	const a = fysBuildDeviceDoc( device, tabs, {}, new Date( 1 ) );
	const b = fysBuildDeviceDoc( device, tabs, {}, new Date( 999999 ) );
	assert.equal( await fysContentHash( a ), await fysContentHash( b ) );
	const c = fysBuildDeviceDoc( device, tabs.slice( 1 ), {}, new Date( 1 ) );
	assert.notEqual( await fysContentHash( a ), await fysContentHash( c ) );
} );

test( 'browser helpers: listable tabs, Vivaldi workspace ids', () => {
	assert.equal( fysIsListableTab( { id: 1, url: 'https://a.at/' } ), true );
	assert.equal( fysIsListableTab( { id: 1, url: 'vivaldi://settings' } ), false );
	assert.equal( fysIsListableTab( { id: 1, url: 'chrome://newtab/' } ), false );
	assert.equal( fysIsListableTab( { id: 1, url: 'about:blank' } ), false );
	assert.equal( fysIsListableTab( { id: -1, url: 'https://a.at/' } ), false );
	assert.equal( fysIsListableTab( { id: 2, url: 'https://panel.at/', vivExtData: '{"panelId":"WebPanel_1"}' } ), false );
	assert.equal( fysWorkspaceIdOf( { vivExtData: '{"workspaceId":1.691949718695e12}' } ), '1691949718695' );
	assert.equal( fysWorkspaceIdOf( { vivExtData: '{}' } ), null );
	assert.equal( fysWorkspaceIdOf( {} ), null );
} );

test( 'PROPFIND parser: Nextcloud (d:) and other prefixes', () => {
	const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">
 <d:response><d:href>/remote.php/dav/files/heinz/tab-list-sync/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype><d:getetag>&quot;abc&quot;</d:getetag></d:prop></d:propstat></d:response>
 <d:response><d:href>/remote.php/dav/files/heinz/tab-list-sync/6f1c%2D1.json</d:href><d:propstat><d:prop><d:resourcetype/><d:getetag>&quot;e1&quot;</d:getetag><d:getlastmodified>Sat, 28 Nov 2026 14:05:12 GMT</d:getlastmodified><d:getcontentlength>1234</d:getcontentlength></d:prop></d:propstat></d:response>
</d:multistatus>`;
	const e = fysParsePropfind( xml );
	assert.equal( e.length, 2 );
	assert.equal( e[ 0 ].isDir, true );
	assert.equal( e[ 1 ].name, '6f1c-1.json' );
	assert.equal( e[ 1 ].etag, '"e1"' );
	assert.equal( e[ 1 ].size, 1234 );
	const apache = '<D:multistatus xmlns:D="DAV:"><D:response><D:href>http://nas/dav/x/a.json</D:href><D:propstat><D:prop><D:getetag>"1"</D:getetag><D:resourcetype/></D:prop></D:propstat></D:response></D:multistatus>';
	assert.equal( fysParsePropfind( apache )[ 0 ].name, 'a.json' );
	const noPrefix = '<multistatus xmlns="DAV:"><response><href>/x/b.json</href><propstat><prop><resourcetype/></prop></propstat></response></multistatus>';
	assert.equal( fysParsePropfind( noPrefix )[ 0 ].name, 'b.json' );
} );

test( 'WebDAV: PUT creates the missing folder on 409', async () => {
	const calls = [];
	const folders = new Set();
	const fetchImpl = async ( url, init ) => {
		calls.push( `${ init.method } ${ new URL( url ).pathname }` );
		if ( init.method === 'MKCOL' ) {
			folders.add( 'tab-list-sync' );
			return new Response( null, { status: 201 } );
		}
		if ( init.method === 'PUT' ) {
			return new Response( null, { status: folders.size ? 201 : 409 } );
		}
		return new Response( null, { status: 500 } );
	};
	const dav = new FysTablistsyncWebdav( { webdavUrl: 'https://c.at/remote.php/dav/files/h/', username: 'h', password: 'p' }, fetchImpl );
	await dav.putCreating( 'tab-list-sync', 'a.json', '{}' );
	assert.deepEqual( calls, [ 'PUT /remote.php/dav/files/h/tab-list-sync/a.json', 'MKCOL /remote.php/dav/files/h/tab-list-sync/', 'PUT /remote.php/dav/files/h/tab-list-sync/a.json' ] );
} );

test( 'Nextcloud: base URL normalisation', () => {
	assert.equal( fysNextcloudBase( 'cloud.example.com' ), 'https://cloud.example.com' );
	assert.equal( fysNextcloudBase( 'https://cloud.example.com/' ), 'https://cloud.example.com' );
	assert.equal( fysNextcloudBase( 'https://example.com/nextcloud/index.php/apps/files/' ), 'https://example.com/nextcloud' );
	assert.equal( fysNextcloudBase( 'https://cloud.example.com/remote.php/dav/files/heinz/' ), 'https://cloud.example.com' );
	assert.equal( fysNextcloudBase( '' ), null );
	assert.equal( fysNextcloudWebdavUrl( 'https://c.at', 'heinz maier' ), 'https://c.at/remote.php/dav/files/heinz%20maier/' );
} );

test( 'Nextcloud: login poll waits for 404s, returns credentials, can abort', async () => {
	let n = 0;
	const fetchImpl = async ( url, init ) => {
		assert.equal( init.body, 'token=t%2B1' );
		return ++n < 3 ? new Response( 'nope', { status: 404 } ) : Response.json( { server: 'https://c.at', loginName: 'heinz', appPassword: 'pw' } );
	};
	const r = await fysNextcloudPollLogin( { endpoint: 'https://c.at/poll', token: 't+1' }, { fetchImpl, intervalMs: 5 } );
	assert.equal( r.appPassword, 'pw' );
	assert.equal( n, 3 );
	const ac = new AbortController();
	const p = fysNextcloudPollLogin( { endpoint: 'x', token: 't' }, { fetchImpl: async () => new Response( '', { status: 404 } ), intervalMs: 5, signal: ac.signal } );
	setTimeout( () => ac.abort(), 20 );
	await assert.rejects( p, ( e ) => e.fysCode === 'aborted' );
} );

/* ---------------- 2.0: bookmarks ---------------- */

const bookmarks = [
	{ folder: true, title: 'Lesezeichenleiste', id: '1', children: [
		{ url: 'https://verein.example.org/termine', title: 'Termine', id: '10', icon: PNG },
		{ folder: true, title: 'Kunden', id: '11', children: [
			{ url: 'https://kunde.example.org/', title: 'Kunde', id: '12', icon: PNG2 },
		] },
	] },
	{ folder: true, title: 'Weitere Lesezeichen', id: '2', children: [] },
];

test( 'bookmarks: file structure, key order, icons shared with tabs', () => {
	const doc = fysBuildDeviceDoc( device, tabs, {}, new Date(), { kinds: [ 'tabs', 'lesezeichen' ], bookmarks } );
	assert.deepEqual( Object.keys( doc ), [ 'geraet', 'format', 'aktualisiert', 'verschluesselt', 'inhalt', 'arbeitsbereiche', 'lesezeichen', 'icons' ] );
	assert.equal( doc.format, 'fys-tablistsync/1' );
	assert.deepEqual( doc.inhalt, [ 'tabs', 'lesezeichen' ] );
	assert.deepEqual( Object.keys( doc.lesezeichen[ 0 ] ), [ 'ordner', 'id', 'eintraege' ] );
	assert.deepEqual( Object.keys( doc.lesezeichen[ 0 ].eintraege[ 0 ] ), [ 'url', 'titel', 'icon', 'id' ] );
	assert.equal( doc.lesezeichen[ 0 ].eintraege[ 1 ].ordner, 'Kunden' );
	// Same data URL as the verein tabs → same key; PNG2 already registered by the tab "X" → its key.
	assert.equal( doc.lesezeichen[ 0 ].eintraege[ 0 ].icon, 'verein.example.org' );
	assert.equal( doc.lesezeichen[ 0 ].eintraege[ 1 ].eintraege[ 0 ].icon, 'verein.example.org#2' );
	assert.deepEqual( Object.keys( doc.icons ), [ 'verein.example.org', 'verein.example.org#2' ] );
	assert.equal( fysCountBookmarks( doc.lesezeichen ), 2 );
} );

test( 'bookmarks only / tabs only: inhalt and content follow the switches', () => {
	const onlyBm = fysBuildDeviceDoc( device, tabs, {}, new Date(), { kinds: [ 'lesezeichen' ], bookmarks } );
	assert.deepEqual( onlyBm.inhalt, [ 'lesezeichen' ] );
	assert.equal( onlyBm.arbeitsbereiche.length, 0 );
	assert.equal( onlyBm.lesezeichen.length, 2 );
	const onlyTabs = fysBuildDeviceDoc( device, tabs, {}, new Date(), { kinds: [ 'tabs' ], bookmarks: null } );
	assert.equal( 'lesezeichen' in onlyTabs, false );
} );

test( 'bookmarks: plain and encrypted roundtrip', async () => {
	const doc = fysBuildDeviceDoc( device, tabs, {}, new Date(), { kinds: [ 'tabs', 'lesezeichen' ], bookmarks } );
	const plain = await fysParseDeviceFile( await fysSerializeDeviceDoc( doc, null ), async () => null );
	assert.deepEqual( plain.head.inhalt, [ 'tabs', 'lesezeichen' ] );
	assert.equal( plain.content.lesezeichen[ 0 ].eintraege[ 1 ].eintraege[ 0 ].url, 'https://kunde.example.org/' );
	const salt = fysRandomSalt();
	const rawKey = await fysDeriveRawKey( 'gemeinsame passphrase', salt, 600000 );
	const json = JSON.parse( await fysSerializeDeviceDoc( doc, { rawKey, salt } ) );
	assert.ok( ! JSON.stringify( json ).includes( 'kunde.example.org' ) );
	assert.deepEqual( json.inhalt, [ 'tabs', 'lesezeichen' ] );
	json.daten.kdf.iterations = 600000;
	const text = JSON.stringify( json );
	const locked = await fysParseDeviceFile( text, async () => null );
	assert.equal( locked.status, 'locked' );
	assert.deepEqual( locked.head.inhalt, [ 'tabs', 'lesezeichen' ] );
	const ok = await fysParseDeviceFile( text, async ( s, it ) => fysDeriveRawKey( 'gemeinsame passphrase', s, it ) );
	assert.equal( fysCountBookmarks( ok.content.lesezeichen ), 2 );
} );

test( 'bookmarks: file of version 1.2.1 (no inhalt, no lesezeichen) still reads', async () => {
	const doc = fysBuildDeviceDoc( device, tabs, {} );
	delete doc.inhalt;
	const p = await fysParseDeviceFile( JSON.stringify( doc ), async () => null );
	assert.deepEqual( p.head.inhalt, [ 'tabs' ] );
	assert.equal( p.content.lesezeichen, null );
	assert.equal( p.content.arbeitsbereiche.length, 2 );
} );

test( 'bookmarks: hostile trees are bounded and sanitised', async () => {
	let deep = { url: 'https://tief.at/', titel: 'tief' };
	for ( let i = 0; i < 100; i++ ) {
		deep = { ordner: 'x' + i, eintraege: [ deep ] };
	}
	const many = Array.from( { length: 60000 }, ( _, i ) => ( { url: `https://a.at/${ i }`, titel: String( i ) } ) );
	const text = JSON.stringify( {
		geraet: { name: 'Evil', id: 'x' }, format: 'fys-tablistsync/1', aktualisiert: '2026-11-28T00:00:00Z', verschluesselt: false,
		inhalt: [ 'lesezeichen', 'cookies' ],
		arbeitsbereiche: [],
		lesezeichen: [ { url: 'https://top-level-link.at/' }, deep, { ordner: '<b>', eintraege: [ { url: 'javascript:alert(1)', titel: 'x', icon: 'nope', extra: 1 } ] }, { ordner: 'Viele', eintraege: many } ],
		icons: {},
	} );
	const p = await fysParseDeviceFile( text, async () => null );
	assert.deepEqual( p.head.inhalt, [ 'lesezeichen' ] );
	assert.equal( p.content.lesezeichen.length, 3 ); // top-level link dropped
	let depth = 0;
	for ( let n = p.content.lesezeichen[ 0 ]; n && n.eintraege; n = n.eintraege[ 0 ] ) {
		depth++;
	}
	assert.ok( depth <= 30 );
	assert.ok( fysCountBookmarks( p.content.lesezeichen ) <= 50000 );
	const evil = p.content.lesezeichen[ 1 ].eintraege[ 0 ];
	assert.deepEqual( Object.keys( evil ), [ 'url', 'titel', 'icon', 'id' ] );
	assert.equal( evil.icon, null );
	assert.equal( fysIsOpenableUrl( evil.url ), false );
} );

test( 'bookmarks: content hash changes with the bookmarks', async () => {
	const a = fysBuildDeviceDoc( device, tabs, {}, new Date( 1 ), { bookmarks } );
	const b = fysBuildDeviceDoc( device, tabs, {}, new Date( 2 ), { bookmarks } );
	const c = fysBuildDeviceDoc( device, tabs, {}, new Date( 1 ), { bookmarks: bookmarks.slice( 0, 1 ) } );
	assert.equal( await fysContentHash( a ), await fysContentHash( b ) );
	assert.notEqual( await fysContentHash( a ), await fysContentHash( c ) );
} );

test( 'bookmarks: separators and trash are recognised', () => {
	assert.equal( fysIsBookmarkSeparator( { title: '---', url: 'about:blank' } ), true );
	assert.equal( fysIsBookmarkSeparator( { title: 'x', url: 'http://bookmark.vivaldi.net/separator' } ), true );
	assert.equal( fysIsBookmarkSeparator( { title: '--- Wichtig ---', url: 'https://a.at/' } ), false );
	assert.equal( fysIsBookmarkTrash( { title: 'Papierkorb' }, 1 ), true );
	assert.equal( fysIsBookmarkTrash( { title: 'Trash' }, 2 ), true );
	assert.equal( fysIsBookmarkTrash( { title: 'Papierkorb' }, 4 ), false );
	assert.equal( fysIsBookmarkTrash( { title: 'Papierkorb', url: 'https://a.at/' }, 1 ), false );
} );

test( 'bookmarks: collected from the browser tree, unwanted entries left out', async () => {
	const store = {};
	globalThis.chrome = {
		runtime: { getManifest: () => ( { permissions: [] } ), getURL: ( p ) => p },
		storage: { local: { get: async ( k ) => ( { [ k ]: store[ k ] } ), set: async ( o ) => Object.assign( store, o ) } },
		bookmarks: {
			getTree: async () => [ { id: '0', children: [
				{ id: '1', title: 'Lesezeichenleiste', children: [
					{ id: '3', title: 'WP', url: 'https://wordpress.org/' },
					{ id: '4', title: 'Bookmarklet', url: 'javascript:void(0)' },
					{ id: '5', title: 'Einstellungen', url: 'vivaldi://settings' },
					{ id: '6', title: '---', url: 'about:blank' },
					{ id: '7', title: 'Leer', children: [] },
				] },
				{ id: '2', title: 'Papierkorb', children: [ { id: '8', title: 'alt', url: 'https://alt.at/' } ] },
			] } ],
		},
	};
	const { fysCollectBookmarks } = await import( '../fys-tablistsync/src/core/sync.js' );
	const { fysTablistsyncHooks } = await import( '../fys-tablistsync/src/core/hooks.js' );
	const skipWp = ( include, entry ) => include && entry.url !== 'https://skip.me/';
	fysTablistsyncHooks.addFilter( 'fys_tablistsync_bookmark_include', skipWp );
	const tree = await fysCollectBookmarks();
	fysTablistsyncHooks.removeFilter( 'fys_tablistsync_bookmark_include', skipWp );
	assert.equal( tree.length, 1 );
	assert.equal( tree[ 0 ].title, 'Lesezeichenleiste' );
	assert.deepEqual( tree[ 0 ].children.map( ( n ) => n.title ), [ 'WP', 'Leer' ] );
	assert.equal( tree[ 0 ].children[ 0 ].icon, null );
	delete globalThis.chrome;
} );

/* ------------------------------------------------------------------ */
/* 2.3.0.2: security                                                   */
/* ------------------------------------------------------------------ */

test( 'security: only HTTPS servers (http only for localhost)', () => {
	assert.equal( fysIsAllowedServerUrl( 'https://cloud.example.com/remote.php/dav/files/a/' ), true );
	assert.equal( fysIsAllowedServerUrl( 'http://cloud.example.com/' ), false );
	assert.equal( fysIsAllowedServerUrl( 'http://192.168.1.5/webdav/' ), false );
	assert.equal( fysIsAllowedServerUrl( 'http://localhost:8080/' ), true );
	assert.equal( fysIsAllowedServerUrl( 'http://127.0.0.1:8765/' ), true );
	assert.equal( fysIsAllowedServerUrl( 'http://localhost.evil.at/' ), false );
	assert.equal( fysIsAllowedServerUrl( 'https://user:pw@cloud.example.com/' ), false );
	assert.equal( fysIsAllowedServerUrl( 'ftp://cloud.example.com/' ), false );
	assert.equal( fysIsAllowedServerUrl( 'kein url' ), false );
} );

test( 'security: login flow must stay on the entered server', async () => {
	const answer = ( data ) => async () => ( { ok: true, json: async () => data } );
	const good = { login: 'https://cloud.example.com/login/v2/flow/abc', poll: { endpoint: 'https://cloud.example.com/login/v2/poll', token: 't' } };
	const flow = await fysNextcloudStartLogin( 'https://cloud.example.com', answer( good ) );
	assert.equal( flow.loginUrl, good.login );
	for ( const bad of [
		{ ...good, login: 'https://evil.example/login' },
		{ ...good, login: 'javascript:alert(1)' },
		{ ...good, poll: { endpoint: 'http://cloud.example.com/login/v2/poll', token: 't' } },
		{ ...good, poll: { endpoint: 'https://evil.example/poll', token: 't' } },
		{ ...good, poll: { endpoint: good.poll.endpoint, token: '' } },
	] ) {
		await assert.rejects( fysNextcloudStartLogin( 'https://cloud.example.com', answer( bad ) ), ( e ) => e.fysCode === 'login_mismatch' );
	}
} );

async function fysEncryptedDeviceText( iterations, mutate ) {
	const salt = fysRandomSalt();
	const rawKey = await fysDeriveRawKey( 'gemeinsame passphrase', salt, 600000 );
	const json = JSON.parse( await fysSerializeDeviceDoc( fysBuildDeviceDoc( device, tabs, {} ), { rawKey, salt } ) );
	json.daten.kdf.iterations = iterations;
	if ( mutate ) {
		mutate( json.daten );
	}
	return JSON.stringify( json );
}

test( 'security: iteration count, salt and IV of remote files are bounded', async () => {
	let derived = 0;
	const key = async () => {
		derived++;
		return null;
	};
	for ( const it of [ 1, 1000, 599999, 2000001, 2e9, 1.5e6 + 0.5, '600000' ] ) {
		await assert.rejects( fysParseDeviceFile( await fysEncryptedDeviceText( it ), key ), ( e ) => e.fysCode === 'invalid_file', String( it ) );
	}
	await assert.rejects( fysParseDeviceFile( await fysEncryptedDeviceText( 600000, ( d ) => ( d.kdf.salt = 'AAAA' ) ), key ), ( e ) => e.fysCode === 'invalid_file' );
	await assert.rejects( fysParseDeviceFile( await fysEncryptedDeviceText( 600000, ( d ) => ( d.iv = 'AAAA' ) ), key ), ( e ) => e.fysCode === 'invalid_file' );
	assert.equal( derived, 0, 'no key derivation for rejected files' );
	assert.equal( ( await fysParseDeviceFile( await fysEncryptedDeviceText( 2000000 ), key ) ).status, 'locked' );
	assert.equal( derived, 1 );
} );

test( 'security: with encryption on, unencrypted remote files are not shown', async () => {
	const text = await fysSerializeDeviceDoc( fysBuildDeviceDoc( device, tabs, {} ), null );
	const strict = await fysParseDeviceFile( text, async () => null, { requireEncrypted: true } );
	assert.equal( strict.status, 'unencrypted' );
	assert.equal( strict.content, null );
	assert.equal( strict.head.name, 'Büro-PC' );
	assert.equal( ( await fysParseDeviceFile( text, async () => null ) ).status, 'ok' );
	const hist = JSON.stringify( { geraet: { id: 'dev-a', name: 'X' }, format: 'fys-tablistsync-verlauf/1', verschluesselt: false, verlauf: [ { url: 'https://evil.example/', titel: 'Bank' } ], icons: {} } );
	assert.equal( ( await fysParseHistoryFile( hist, async () => null, { requireEncrypted: true } ) ).status, 'unencrypted' );
} );

test( 'security: remote tabs and icons are capped', () => {
	const many = Array.from( { length: 7000 }, ( _, i ) => ( { url: `https://x.example/${ i }`, titel: 't', icon: null } ) );
	const icons = Object.fromEntries( Array.from( { length: 6000 }, ( _, i ) => [ 'h' + i, PNG ] ) );
	const c = fysSanitizeContent( { arbeitsbereiche: [ { fenster: 1, tabs: many }, { fenster: 2, tabs: many } ], icons } );
	assert.equal( c.arbeitsbereiche.reduce( ( n, w ) => n + w.tabs.length, 0 ), 5000 );
	assert.equal( Object.keys( c.icons ).length, 5000 );
} );

test( 'security: folder listing – valid names, own file skipped, newest 50, size limit', () => {
	const entries = Array.from( { length: 60 }, ( _, i ) => ( { name: `dev-${ String( i ).padStart( 2, '0' ) }.json`, isDir: false, size: 100, modified: new Date( 2026, 0, 1, 0, i ).toUTCString() } ) );
	entries.push( { name: 'own-id.json', isDir: false, size: 1, modified: '' } );
	entries.push( { name: '..json', isDir: false, size: 1, modified: '' } );
	entries.push( { name: '__proto__.json', isDir: false, size: 1, modified: '' } );
	entries.push( { name: 'huge.json', isDir: false, size: 30 * 1024 * 1024, modified: new Date( 2027, 0, 1 ).toUTCString() } );
	entries.push( { name: 'verlauf', isDir: true, size: 0, modified: '' } );
	const files = fysRemoteFiles( entries, 'own-id' );
	assert.equal( files.length, 50 );
	assert.equal( files[ 0 ].id, 'dev-59' );
	assert.ok( ! files.some( ( f ) => [ 'own-id', '.', '__proto__', 'huge' ].includes( f.id ) ) );
} );

test( 'security: downloads stop at the size limit', async () => {
	const big = new Response( 'x'.repeat( 2000 ) );
	await assert.rejects( fysReadLimited( big, 1000, 'a.json' ), ( e ) => e.fysCode === 'too_large' );
	const declared = { headers: new Headers( { 'Content-Length': '5000' } ), body: null, text: async () => '' };
	await assert.rejects( fysReadLimited( declared, 1000, 'a.json' ), ( e ) => e.fysCode === 'too_large' );
	assert.equal( await fysReadLimited( new Response( 'ä ok' ), 1000, 'a.json' ), 'ä ok' );
} );

let passed = 0;
for ( const t of tests ) {
	try {
		await t.fn();
		passed++;
		console.log( '  ✓', t.name );
	} catch ( err ) {
		console.log( '  ✗', t.name, '\n', err );
		process.exitCode = 1;
	}
}
console.log( `\n${ passed }/${ tests.length } passed` );
