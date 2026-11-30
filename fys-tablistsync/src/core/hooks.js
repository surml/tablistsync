/**
 * Hooks system (filters & actions), modelled after the WordPress plugin API.
 *
 * Filters transform a value:   fysTablistsyncHooks.addFilter( 'fys_tablistsync_tab_include', ( include, tab ) => … );
 * Actions run side effects:     fysTablistsyncHooks.addAction( 'fys_tablistsync_after_sync', ( result ) => … );
 *
 * Callbacks may be async. Lower priority runs first (default 10).
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

export class FysTablistsyncHooks {
	constructor() {
		/** @type {Map<string, Array<{cb: Function, priority: number, seq: number}>>} */
		this.filters = new Map();
		/** @type {Map<string, Array<{cb: Function, priority: number, seq: number}>>} */
		this.actions = new Map();
		this.seq = 0;
	}

	static add( map, name, cb, priority ) {
		if ( typeof cb !== 'function' ) {
			throw new TypeError( `Hook callback for "${ name }" must be a function.` );
		}
		const list = map.get( name ) || [];
		list.push( { cb, priority: Number.isFinite( priority ) ? priority : 10, seq: 0 } );
		map.set( name, list );
		return list[ list.length - 1 ];
	}

	static sorted( list ) {
		return [ ...list ].sort( ( a, b ) => a.priority - b.priority || a.seq - b.seq );
	}

	addFilter( name, cb, priority = 10 ) {
		FysTablistsyncHooks.add( this.filters, name, cb, priority ).seq = this.seq++;
	}

	removeFilter( name, cb ) {
		const list = this.filters.get( name );
		if ( list ) {
			this.filters.set( name, list.filter( ( entry ) => entry.cb !== cb ) );
		}
	}

	hasFilter( name ) {
		return ( this.filters.get( name ) || [] ).length > 0;
	}

	/**
	 * Pass a value through all callbacks registered for a filter.
	 *
	 * @param {string} name  Filter name.
	 * @param {*}      value Value to filter.
	 * @param {...*}   args  Extra context arguments.
	 * @return {Promise<*>} Filtered value.
	 */
	async applyFilters( name, value, ...args ) {
		const list = this.filters.get( name );
		if ( ! list || ! list.length ) {
			return value;
		}
		let result = value;
		for ( const entry of FysTablistsyncHooks.sorted( list ) ) {
			result = await entry.cb( result, ...args );
		}
		return result;
	}

	addAction( name, cb, priority = 10 ) {
		FysTablistsyncHooks.add( this.actions, name, cb, priority ).seq = this.seq++;
	}

	removeAction( name, cb ) {
		const list = this.actions.get( name );
		if ( list ) {
			this.actions.set( name, list.filter( ( entry ) => entry.cb !== cb ) );
		}
	}

	/**
	 * Run all callbacks of an action. Errors in one callback do not stop the others.
	 *
	 * @param {string} name Action name.
	 * @param {...*}   args Arguments.
	 */
	async doAction( name, ...args ) {
		const list = this.actions.get( name );
		if ( ! list ) {
			return;
		}
		for ( const entry of FysTablistsyncHooks.sorted( list ) ) {
			try {
				await entry.cb( ...args );
			} catch ( err ) {
				console.error( `[fys-tablistsync] action "${ name }" failed:`, err );
			}
		}
	}
}

/** Shared instance used by the whole extension. */
export const fysTablistsyncHooks = new FysTablistsyncHooks();
