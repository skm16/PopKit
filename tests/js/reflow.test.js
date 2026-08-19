/**
 * Unit tests for making room for a notification bar.
 *
 * `src/frontend/reflow.js` is the only part of the runtime that writes to an
 * element it does not own — the document root — so the property that matters
 * most is not that it applies the offset but that it always takes it back. A bar
 * that reserves room and fails to release it leaves the visitor's page
 * permanently indented, with nothing on screen to explain it.
 *
 * Three things are pinned here:
 *
 * 1. **Reservations sum.** `openElements` in `dialog.js` is a Set and only
 *    modals are exclusive, so two bars can be open at once. Tracking one offset
 *    instead of one per bar would let the second overwrite the first's
 *    reservation and re-cover the content the first had just uncovered.
 *
 * 2. **The root's own padding survives.** The offset is added to whatever the
 *    page already set, and that value is restored exactly on release.
 *
 * 3. **Only a bar against an edge reserves anything.** `push` on a modal or on a
 *    `lower_third` bar is refused in storage by `Meta::sanitize_display()`; this
 *    is the second gate, and it has to hold on its own, because markup can be
 *    hand-written and meta can be set by code that never went through REST.
 *
 * jsdom reports every element as zero-sized, so `getBoundingClientRect` is
 * stubbed per element. That is the whole of the simulation — the module reads
 * nothing else off the layout.
 *
 * @see includes/class-meta.php -> Meta::resolve_reflow()
 */

/* global describe, it, expect, beforeEach, afterEach */

import { releaseRoom, reserveRoom } from '../../src/frontend/reflow.js';

/**
 * Every bar built during the current test, so it can be released afterwards.
 *
 * The module keeps its reservations at module scope, which is correct — there is
 * one document to offset and one set of open bars offsetting it — and it means a
 * test that leaves a bar reserved corrupts the next one's arithmetic. Releasing
 * them in `afterEach` is not only hygiene: it exercises the same path the
 * runtime relies on, so a leak here would be a leak in production too.
 *
 * @type {Element[]}
 */
let built = [];

/**
 * Builds a popup root with the attributes the module reads.
 *
 * @param {Object} attributes Attribute name => value.
 * @param {number} height     Height the element should report.
 * @return {Element} Bar, attached to the document.
 */
function bar( attributes, height ) {
	const element = document.createElement( 'div' );

	Object.entries( attributes ).forEach( ( [ name, value ] ) =>
		element.setAttribute( name, value )
	);

	element.getBoundingClientRect = () => ( { height } );

	document.body.appendChild( element );
	built.push( element );

	return element;
}

/**
 * The root's current inline padding, as the two strings the module writes.
 *
 * @return {{top: string, bottom: string}} Inline padding.
 */
function rootPadding() {
	return {
		top: document.documentElement.style.paddingTop,
		bottom: document.documentElement.style.paddingBottom,
	};
}

/**
 * Returns the document to a page popkit has never touched.
 *
 * @return {void}
 */
function reset() {
	built.forEach( ( element ) => releaseRoom( element ) );
	built = [];

	document.body.replaceChildren();
	document.documentElement.style.removeProperty( 'padding-top' );
	document.documentElement.style.removeProperty( 'padding-bottom' );
}

describe( 'reserving room for a notification bar', () => {
	beforeEach( reset );
	afterEach( reset );

	it( 'leaves the root untouched once every bar has closed', () => {
		const element = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'top' },
			60
		);

		reserveRoom( element );
		releaseRoom( element );

		// Not merely empty — the attribute itself is gone, so the root carries
		// no evidence a popup was ever open.
		expect( document.documentElement.getAttribute( 'style' ) ).toBeFalsy();
	} );

	it( 'moves the page down for a bar pinned to the top', () => {
		const element = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'top' },
			60
		);

		reserveRoom( element );

		expect( rootPadding().top ).toBe( '60px' );
		expect( rootPadding().bottom ).toBe( '' );
	} );

	it( 'makes room at the bottom for a bar pinned there', () => {
		const element = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'bottom' },
			42
		);

		reserveRoom( element );

		expect( rootPadding().bottom ).toBe( '42px' );
		expect( rootPadding().top ).toBe( '' );
	} );

	it( 'gives the room back when the bar closes', () => {
		const element = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'top' },
			60
		);

		reserveRoom( element );
		releaseRoom( element );

		// Removed rather than zeroed. A popup that has closed should leave no
		// trace on an element it does not own.
		expect( rootPadding().top ).toBe( '' );
	} );

	it( 'reserves nothing for a bar that lies over the page', () => {
		const element = bar( { 'data-popkit-position': 'top' }, 60 );

		reserveRoom( element );

		expect( rootPadding().top ).toBe( '' );
	} );

	it( 'reserves nothing for a lower-third bar, which is against no edge', () => {
		const element = bar(
			{
				'data-popkit-reflow': 'push',
				'data-popkit-position': 'lower_third',
			},
			60
		);

		reserveRoom( element );

		expect( rootPadding().top ).toBe( '' );
		expect( rootPadding().bottom ).toBe( '' );
	} );

	it( 'sums two bars sharing an edge', () => {
		const first = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'top' },
			60
		);
		const second = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'top' },
			25
		);

		reserveRoom( first );
		reserveRoom( second );

		expect( rootPadding().top ).toBe( '85px' );
	} );

	it( 'keeps the surviving bar’s room when one of two closes', () => {
		const first = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'top' },
			60
		);
		const second = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'top' },
			25
		);

		reserveRoom( first );
		reserveRoom( second );
		releaseRoom( first );

		expect( rootPadding().top ).toBe( '25px' );

		releaseRoom( second );

		expect( rootPadding().top ).toBe( '' );
	} );

	it( 'keeps separate totals for the two edges', () => {
		const top = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'top' },
			60
		);
		const bottom = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'bottom' },
			30
		);

		reserveRoom( top );
		reserveRoom( bottom );

		expect( rootPadding() ).toEqual( { top: '60px', bottom: '30px' } );
	} );

	it( 'adds to the padding the page already had, and puts it back', () => {
		document.documentElement.style.paddingTop = '10px';

		const element = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'top' },
			60
		);

		reserveRoom( element );

		expect( rootPadding().top ).toBe( '70px' );

		releaseRoom( element );

		// The page's own value, not an empty string: this one was not popkit's
		// to remove.
		expect( rootPadding().top ).toBe( '10px' );
	} );

	it( 'ignores a release for a bar that reserved nothing', () => {
		const element = bar( { 'data-popkit-position': 'top' }, 60 );

		releaseRoom( element );

		expect( rootPadding().top ).toBe( '' );
	} );

	it( 'survives being handed something that is not an element', () => {
		expect( () => reserveRoom( null ) ).not.toThrow();
		expect( () => reserveRoom( undefined ) ).not.toThrow();
		expect( () => reserveRoom( {} ) ).not.toThrow();
		expect( () => releaseRoom( null ) ).not.toThrow();
	} );

	it( 'replaces a bar’s own reservation rather than doubling it', () => {
		const element = bar(
			{ 'data-popkit-reflow': 'push', 'data-popkit-position': 'top' },
			60
		);

		reserveRoom( element );
		reserveRoom( element );

		expect( rootPadding().top ).toBe( '60px' );
	} );
} );
