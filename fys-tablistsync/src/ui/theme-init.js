/**
 * Applies the chosen appearance before the page renders (no flash).
 * The value is mirrored from the settings into localStorage by common.js.
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */
( function () {
	var theme = 'auto';
	try {
		theme = window.localStorage.getItem( 'fys_tablistsync_theme' ) || 'auto';
	} catch ( e ) {}
	document.documentElement.setAttribute( 'data-fys-theme', /^(auto|light|dark)$/.test( theme ) ? theme : 'auto' );
}() );
