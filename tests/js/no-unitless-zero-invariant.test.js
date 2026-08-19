/**
 * Enforcement of the unit-bearing-zero invariant across the stylesheets.
 *
 * Every custom property in `src/styles/` is declared with a unit, including the
 * ones whose value is zero: `0px`, never `0`. This looks like a style preference
 * and is not one — it is the difference between a working declaration and a
 * silently discarded one.
 *
 * ## What goes wrong
 *
 * A token is substituted textually, and only then is the result parsed. So
 * `min-height: calc(var(--popkit-close-size) + 2 * var(--popkit-border-width))`
 * becomes `calc(44px + 2 * 0)` when the border token is a bare zero — and in
 * `calc()`, a unitless zero is a `<number>`, not a length. Adding a number to a
 * length is invalid, the declaration is dropped at computed-value time, and
 * `min-height` falls back to `auto`.
 *
 * The failure is worse than "the calc does nothing", because the affected case
 * is the *unbordered* one. A stylesheet mutated this way keeps working for every
 * popup with a border and breaks for every popup without one — the exact
 * popups that floor was written to protect. Measured, when this was reintroduced
 * deliberately to prove the point: a bottom-pinned bar with spacing "none"
 * put the close button's hit area at 817.97px in an 800px viewport, while the
 * bordered case sat comfortably on screen and reported green.
 *
 * That asymmetry is what makes this worth a guard rather than a comment. A
 * regression here does not fail loudly; it fails in the branch a border-focused
 * test does not cover.
 *
 * ## Why the linter is not the guard
 *
 * Stylelint's `length-zero-no-unit` is enabled in this project and would
 * ordinarily strip these units — `wp-scripts`' shared config exempts custom
 * properties (`ignore: ["custom-properties"]`), which is the only reason `0px`
 * survives `npm run lint:css` today. That exemption is a default in somebody
 * else's config. It can change in a dependency bump, and `--fix` would then
 * rewrite every one of these tokens and hand back a green lint run.
 *
 * So the rule is asserted here, where this repository owns it.
 *
 * ## Scope
 *
 * Every `.css` file under `src/styles/`, discovered rather than listed, so a
 * stylesheet added later is covered without an edit here.
 *
 * Source rather than `dist/`, and that is only sound because the build does not
 * touch these values: esbuild minifies a custom property's value as an opaque
 * token stream, so `--popkit-border-width: 0px` is emitted verbatim while a
 * `border-width: 0px` on an ordinary property would be shortened to `0`. Were
 * that to change, `dist/frontend.css` would need scanning too — the invariant
 * belongs to the stylesheet the browser parses, and this file guards it upstream
 * of that on the strength of a build that is known to pass it through.
 *
 * The rule is "no custom property is declared as a bare `0`" rather than
 * anything about lengths specifically, because a token's type is not written
 * down anywhere a scanner can read. The narrower rule needs no type inference
 * and costs nothing: no token in this plugin needs to be the number zero.
 * Unitless numbers that are not zero are untouched — `--popkit-z-index: 999999`
 * is a `<number>` by nature and is not a length waiting to enter a `calc()`.
 *
 * @see src/styles/frontend.css -> `.popkit-popup__container`
 * @see tests/e2e/accessibility.spec.js -> the close button survives a bar with
 *      no inner spacing
 */

/* global describe, it, expect */

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

/**
 * Plugin root, resolved from this file rather than from the working directory.
 *
 * @type {string}
 */
const PLUGIN_ROOT = join( __dirname, '..', '..' );

/**
 * Directory holding every stylesheet the build compiles.
 *
 * @type {string}
 */
const STYLES_DIR = join( PLUGIN_ROOT, 'src', 'styles' );

/**
 * Strips CSS block comments, keeping one entry per source line.
 *
 * Line-based rather than whole-file, because a report naming a line number is
 * one somebody can act on. Comments are removed rather than skipped over so that
 * prose *about* a token — this file's own subject matter, and there is a good
 * deal of it in `frontend.css` — cannot be mistaken for a declaration of one.
 *
 * @param {string} source Stylesheet source.
 * @return {string[]} Lines with comment spans blanked out.
 */
function stripComments( source ) {
	const lines = [];
	let inComment = false;

	source.split( '\n' ).forEach( ( line ) => {
		let text = '';
		let index = 0;

		while ( index < line.length ) {
			if ( inComment ) {
				const end = line.indexOf( '*/', index );

				if ( -1 === end ) {
					index = line.length;
				} else {
					inComment = false;
					index = end + 2;
				}

				continue;
			}

			const start = line.indexOf( '/*', index );

			if ( -1 === start ) {
				text += line.slice( index );
				index = line.length;
			} else {
				text += line.slice( index, start );
				inComment = true;
				index = start + 2;
			}
		}

		lines.push( text );
	} );

	return lines;
}

/**
 * Finds custom properties declared as a bare zero.
 *
 * One declaration per line is assumed, which holds throughout `src/styles/` and
 * is what `npm run lint:css` already enforces. The value is cut at the first
 * `;`, which is safe here because no value in these stylesheets contains one —
 * there are no `content` strings and no data URIs.
 *
 * @param {string} source Stylesheet source.
 * @return {Array<{name: string, line: number}>} Offending declarations.
 */
function unitlessZeroTokens( source ) {
	const found = [];

	stripComments( source ).forEach( ( line, index ) => {
		const trimmed = line.trim();

		if ( ! trimmed.startsWith( '--' ) ) {
			return;
		}

		const colon = trimmed.indexOf( ':' );

		if ( -1 === colon ) {
			return;
		}

		if (
			'0' !==
			trimmed
				.slice( colon + 1 )
				.split( ';' )[ 0 ]
				.trim()
		) {
			return;
		}

		found.push( {
			name: trimmed.slice( 0, colon ).trim(),
			line: index + 1,
		} );
	} );

	return found;
}

/**
 * Every stylesheet under `src/styles/`, as file names.
 *
 * @return {string[]} File names, sorted.
 */
const stylesheets = () =>
	readdirSync( STYLES_DIR )
		.filter( ( name ) => name.endsWith( '.css' ) )
		.sort();

describe( 'unit-bearing zero invariant', () => {
	it( 'scans every stylesheet in the directory, not a hard-coded list', () => {
		const files = stylesheets();

		// A scanner that silently matched nothing would pass every assertion
		// below. This is the check that the directory was actually read.
		expect( files.length ).toBeGreaterThan( 0 );
		expect( files ).toContain( 'frontend.css' );
		expect( files ).toContain( 'themes.css' );
	} );

	it.each( stylesheets() )(
		'%s declares no custom property as a bare zero',
		( file ) => {
			const source = readFileSync( join( STYLES_DIR, file ), 'utf8' );
			const offenders = unitlessZeroTokens( source );
			const report = offenders
				.map( ( { name, line } ) => `${ file }:${ line } ${ name }: 0` )
				.join( '\n' );

			expect( report ).toBe( '' );
		}
	);

	// The scanner itself, because a broken scanner and a clean stylesheet look
	// exactly alike from the assertions above.
	describe( 'the scanner', () => {
		it( 'reports a bare zero and its line', () => {
			const source = [
				':root {',
				'\t--popkit-border-width: 0;',
				'}',
			].join( '\n' );

			expect( unitlessZeroTokens( source ) ).toEqual( [
				{ name: '--popkit-border-width', line: 2 },
			] );
		} );

		it( 'accepts a zero that carries a unit', () => {
			const source = ':root {\n\t--popkit-border-width: 0px;\n}';

			expect( unitlessZeroTokens( source ) ).toEqual( [] );
		} );

		it( 'accepts a unitless number that is not zero', () => {
			const source = ':root {\n\t--popkit-z-index: 999999;\n}';

			expect( unitlessZeroTokens( source ) ).toEqual( [] );
		} );

		it( 'ignores a declaration written inside a comment', () => {
			const source = [
				'/*',
				' * --popkit-border-width: 0; is what this used to say.',
				' */',
				':root {',
				'\t--popkit-border-width: 0px;',
				'}',
			].join( '\n' );

			expect( unitlessZeroTokens( source ) ).toEqual( [] );
		} );

		it( 'ignores an ordinary property whose value is zero', () => {
			const source =
				'dialog.popkit-popup {\n\tborder: 0;\n\tpadding: 0;\n}';

			expect( unitlessZeroTokens( source ) ).toEqual( [] );
		} );

		it( 'resumes scanning after a comment closes mid-line', () => {
			const source = '/* off */ --popkit-radius: 0; /* on */';

			expect( unitlessZeroTokens( source ) ).toEqual( [
				{ name: '--popkit-radius', line: 1 },
			] );
		} );
	} );
} );
