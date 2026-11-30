/**
 * Shared UI helpers.
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

import { fysTablistsyncApi as api } from '../core/browser.js';

export function fysT( key, subs ) {
	return api.i18n.getMessage( key, subs ) || key;
}

export function fysApplyI18n( root = document ) {
	document.documentElement.lang = api.i18n.getUILanguage();
	root.querySelectorAll( '[data-i18n]' ).forEach( ( el ) => {
		el.textContent = fysT( el.dataset.i18n );
	} );
	root.querySelectorAll( '[data-i18n-placeholder]' ).forEach( ( el ) => {
		el.placeholder = fysT( el.dataset.i18nPlaceholder );
	} );
	root.querySelectorAll( '[data-i18n-title]' ).forEach( ( el ) => {
		el.title = fysT( el.dataset.i18nTitle );
	} );
}

export async function fysSend( type, payload = {} ) {
	const res = await api.runtime.sendMessage( { type, ...payload } );
	if ( ! res ) {
		throw Object.assign( new Error( 'No response.' ), { code: 'unknown' } );
	}
	if ( ! res.ok ) {
		throw Object.assign( new Error( res.error.message ), res.error );
	}
	return res.result;
}

/** Translated error text by code (err_<code>), raw message as fallback. */
export function fysErrorText( err ) {
	const code = ( err && ( err.code || err.fysCode ) ) || 'unknown';
	return api.i18n.getMessage( 'err_' + code ) || ( err && err.message ) || String( err );
}

export function fysEl( tag, attrs = {}, ...children ) {
	const el = document.createElement( tag );
	for ( const [ k, v ] of Object.entries( attrs ) ) {
		if ( v === null || v === undefined || v === false ) {
			continue;
		}
		if ( k === 'class' ) {
			el.className = v;
		} else if ( k.startsWith( 'on' ) && typeof v === 'function' ) {
			el.addEventListener( k.slice( 2 ), v );
		} else {
			el.setAttribute( k, v === true ? '' : v );
		}
	}
	for ( const child of children.flat() ) {
		if ( child !== null && child !== undefined && child !== false ) {
			el.append( child instanceof Node ? child : document.createTextNode( String( child ) ) );
		}
	}
	return el;
}

export function fysFormatTime( ts ) {
	if ( ! ts ) {
		return '–';
	}
	const d = new Date( ts );
	const sameDay = new Date().toDateString() === d.toDateString();
	return d.toLocaleString( api.i18n.getUILanguage(), sameDay ? { timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' } );
}

/**
 * Apply the appearance (auto | light | dark) and remember it for theme-init.js.
 *
 * @param {string} theme Appearance.
 */
export function fysApplyTheme( theme ) {
	const value = [ 'auto', 'light', 'dark' ].includes( theme ) ? theme : 'auto';
	document.documentElement.setAttribute( 'data-fys-theme', value );
	try {
		window.localStorage.setItem( 'fys_tablistsync_theme', value );
	} catch ( e ) {
		// storage unavailable – attribute is still set
	}
}
