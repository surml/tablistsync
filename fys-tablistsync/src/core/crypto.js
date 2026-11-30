/**
 * Optional end-to-end encryption with WebCrypto only.
 *
 * Every device encrypts its own file with a key derived from the shared passphrase
 * and its own random salt (PBKDF2-SHA-256, 600 000 iterations → AES-256-GCM).
 * The salt is stored in the file, so no shared server file is needed.
 * Derived keys are cached per salt, so the expensive derivation runs once per device.
 *
 * @package fys-tablistsync
 * @author  furioSys
 * @license GPL-3.0-or-later
 */

export const FYS_TABLISTSYNC_ITERATIONS = 600000;

/** Accepted iteration counts in files of other devices (protects against too weak or endlessly slow derivation). */
export const FYS_TABLISTSYNC_ITERATIONS_MIN = 600000;
export const FYS_TABLISTSYNC_ITERATIONS_MAX = 2000000;

const fysEnc = new TextEncoder();
const fysDec = new TextDecoder();

export function fysToB64( buf ) {
	const bytes = buf instanceof Uint8Array ? buf : new Uint8Array( buf );
	let bin = '';
	for ( let i = 0; i < bytes.length; i += 0x8000 ) {
		bin += String.fromCharCode.apply( null, bytes.subarray( i, i + 0x8000 ) );
	}
	return btoa( bin );
}

export function fysFromB64( b64 ) {
	const bin = atob( b64 );
	const out = new Uint8Array( bin.length );
	for ( let i = 0; i < bin.length; i++ ) {
		out[ i ] = bin.charCodeAt( i );
	}
	return out;
}

export function fysRandomSalt() {
	return fysToB64( crypto.getRandomValues( new Uint8Array( 16 ) ) );
}

async function fysPipe( bytes, stream ) {
	return new Uint8Array( await new Response( new Blob( [ bytes ] ).stream().pipeThrough( stream ) ).arrayBuffer() );
}

/** @return {Promise<string>} Raw AES key, base64 (for caching). */
export async function fysDeriveRawKey( passphrase, salt, iterations = FYS_TABLISTSYNC_ITERATIONS ) {
	const material = await crypto.subtle.importKey( 'raw', fysEnc.encode( passphrase ), 'PBKDF2', false, [ 'deriveBits' ] );
	const bits = await crypto.subtle.deriveBits( { name: 'PBKDF2', hash: 'SHA-256', salt: fysFromB64( salt ), iterations }, material, 256 );
	return fysToB64( bits );
}

async function fysAesKey( rawB64 ) {
	return crypto.subtle.importKey( 'raw', fysFromB64( rawB64 ), { name: 'AES-GCM' }, false, [ 'encrypt', 'decrypt' ] );
}

function fysB64Length( b64 ) {
	try {
		return fysFromB64( String( b64 ) ).length;
	} catch ( e ) {
		return -1;
	}
}

/**
 * Check an envelope from a remote file before any key is derived.
 *
 * @param {*} env Envelope ("daten").
 * @return {{salt: string, iterations: number}|null} Key parameters, or null if the envelope is not acceptable.
 */
export function fysCheckEnvelope( env ) {
	if ( ! env || typeof env !== 'object' || ! env.kdf || typeof env.kdf !== 'object' ) {
		return null;
	}
	const iterations = env.kdf.iterations === undefined ? FYS_TABLISTSYNC_ITERATIONS : env.kdf.iterations;
	if ( ! Number.isInteger( iterations ) || iterations < FYS_TABLISTSYNC_ITERATIONS_MIN || iterations > FYS_TABLISTSYNC_ITERATIONS_MAX ) {
		return null;
	}
	if ( typeof env.kdf.salt !== 'string' || fysB64Length( env.kdf.salt ) !== 16 ) {
		return null;
	}
	if ( typeof env.iv !== 'string' || fysB64Length( env.iv ) !== 12 ) {
		return null;
	}
	if ( typeof env.ct !== 'string' || ! env.ct.length ) {
		return null;
	}
	return { salt: env.kdf.salt, iterations };
}

/**
 * Encrypt a value.
 *
 * @param {*}      value  JSON-serialisable value.
 * @param {string} rawKey Raw key (base64).
 * @param {string} salt   Salt the key was derived with.
 * @return {Promise<object>} Envelope stored as "daten" in the device file.
 */
export async function fysEncrypt( value, rawKey, salt ) {
	const iv = crypto.getRandomValues( new Uint8Array( 12 ) );
	const plain = await fysPipe( fysEnc.encode( JSON.stringify( value ) ), new CompressionStream( 'gzip' ) );
	const ct = await crypto.subtle.encrypt( { name: 'AES-GCM', iv }, await fysAesKey( rawKey ), plain );
	return {
		alg: 'AES-256-GCM',
		kdf: { alg: 'PBKDF2-SHA-256', iterations: FYS_TABLISTSYNC_ITERATIONS, salt },
		komprimiert: 'gzip',
		iv: fysToB64( iv ),
		ct: fysToB64( ct ),
	};
}

/**
 * Decrypt an envelope. Throws { fysCode: 'decrypt_failed' } on a wrong key.
 *
 * @param {object} env    Envelope.
 * @param {string} rawKey Raw key (base64) for env.kdf.salt.
 * @return {Promise<*>} Value.
 */
export async function fysDecrypt( env, rawKey ) {
	let plain;
	try {
		plain = await crypto.subtle.decrypt( { name: 'AES-GCM', iv: fysFromB64( env.iv ) }, await fysAesKey( rawKey ), fysFromB64( env.ct ) );
	} catch ( e ) {
		throw Object.assign( new Error( 'Decryption failed.' ), { fysCode: 'decrypt_failed' } );
	}
	let bytes = new Uint8Array( plain );
	if ( env.komprimiert === 'gzip' ) {
		bytes = await fysPipe( bytes, new DecompressionStream( 'gzip' ) );
	}
	return JSON.parse( fysDec.decode( bytes ) );
}

/**
 * Key cache: { [passphraseFingerprint + salt]: rawKey }.
 * The fingerprint makes cached keys invalid when the passphrase changes.
 */
export async function fysPassphraseFingerprint( passphrase ) {
	const digest = await crypto.subtle.digest( 'SHA-256', fysEnc.encode( 'fys-tablistsync:' + passphrase ) );
	return fysToB64( digest ).slice( 0, 16 );
}
