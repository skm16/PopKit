/**
 * A notification bar that moves the page instead of covering it.
 *
 * Every other layer of this feature is tested somewhere cheaper: the sanitizer's
 * resolution in the integration suite, the arithmetic and the release path in
 * `tests/js/reflow.test.js` against jsdom. What none of those can answer is the
 * only question an author actually asks — *did the page move?* — because it
 * depends on a real browser laying out a real bar and reporting a real height.
 *
 * So the assertions here are geometric. They read the rendered bar's bounding
 * box and the room reserved for it and compare the two, rather than checking
 * that some attribute was written. An implementation that reserved the wrong
 * number, or reserved it at the wrong edge, passes every string comparison and
 * fails these.
 *
 * ## Why the two bars are asserted against each other
 *
 * The overlay case is not decoration. "Push reserves room" is only meaningful
 * beside "overlay reserves none" — without the pair, a bug that reserved room
 * unconditionally would satisfy the push test and nobody would notice until a
 * site with an ordinary banner grew an unexplained gap at the top of every page.
 *
 * @see src/frontend/reflow.js
 * @see docs/data-model.md -> Display -> `reflow` moves the page instead of covering it
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

/** REST collection for the popup post type. */
const POPUP_PATH = '/wp/v2/popkit_popup';

/**
 * Page the fixtures are opened on.
 *
 * The clean fixture page, for the reason `themes.spec.js` gives: the seeded
 * fixture popup targets `/popkit-e2e/`, popkit opens one popup per pageview, and
 * a fixture that loses that race renders closed and reads as a broken feature.
 */
const PAGE_SLUG = 'popkit-e2e-clean';

/** The close control, addressed by the contract attribute rather than by class. */
const CLOSE_BUTTON = '[data-popkit-close]';

/**
 * Ids created here, removed in `afterEach`.
 *
 * @type {number[]}
 */
const created = [];

/**
 * Publishes a banner in one position and reflow mode, opening on page load.
 *
 * @param {Object} requestUtils Playwright fixture.
 * @param {string} position     `top` or `bottom`.
 * @param {string} reflow       `push` or `overlay`.
 * @return {Promise<string>} The popup's slug.
 */
const createBanner = async ( requestUtils, position, reflow ) => {
	const slug = `reflow-${ position }-${ reflow }`;

	const popup = await requestUtils.rest( {
		method: 'POST',
		path: POPUP_PATH,
		data: {
			title: `Reflow ${ position } ${ reflow }`,
			slug,
			status: 'publish',
			content:
				'<!-- wp:heading --><h2>Free delivery this week</h2><!-- /wp:heading -->' +
				'<!-- wp:paragraph --><p>On every order over twenty pounds.</p><!-- /wp:paragraph -->',
			meta: {
				_popkit_triggers: [
					{ type: 'page_load', values: { delay_ms: 0 } },
				],
				_popkit_display: {
					layout: 'banner',
					theme: 'light',
					size: 'medium',
					position,
					reflow,

					// No animation: this file measures geometry, and a bar that is
					// still moving reports a height that depends on when it was
					// asked.
					animation: 'none',
					overlay: false,
					close_on_overlay_click: false,
				},
			},
		},
	} );

	created.push( popup.id );

	return slug;
};

/**
 * Opens the fixture page and waits for the bar to be painted.
 *
 * @param {Object} page Playwright page.
 * @param {string} slug Popup slug.
 * @return {Promise<void>}
 */
const openBanner = async ( page, slug ) => {
	await page.goto( `/${ PAGE_SLUG }/` );

	await expect(
		page.locator(
			`[data-popkit-slug="${ slug }"] .popkit-popup__container`
		)
	).toBeVisible();
};

/**
 * Reads the room reserved on the document root, in pixels.
 *
 * Taken from the inline style rather than the computed value, so that "reserved
 * nothing" and "reserved zero" stay distinguishable — the module removes the
 * declaration rather than writing `0px`, and a computed read would report the
 * same string either way.
 *
 * @param {Object} page Playwright page.
 * @return {Promise<{top: string, bottom: string}>} Inline padding.
 */
const reservedRoom = ( page ) =>
	page.evaluate( () => ( {
		top: document.documentElement.style.paddingTop,
		bottom: document.documentElement.style.paddingBottom,
	} ) );

test.describe( 'a notification bar that moves the page', () => {
	test.afterEach( async ( { requestUtils } ) => {
		while ( created.length ) {
			const id = created.pop();

			try {
				await requestUtils.rest( {
					method: 'DELETE',
					path: `${ POPUP_PATH }/${ id }`,
					params: { force: true },
				} );
			} catch {
				// Already gone is not a failure worth masking the real one with.
			}
		}
	} );

	for ( const position of [ 'top', 'bottom' ] ) {
		test( `a ${ position } bar reserves exactly its own height`, async ( {
			page,
			requestUtils,
		} ) => {
			const slug = await createBanner( requestUtils, position, 'push' );

			await openBanner( page, slug );

			const bar = page.locator( `[data-popkit-slug="${ slug }"]` );
			const box = await bar.boundingBox();

			expect( box.height ).toBeGreaterThan( 0 );

			const room = await reservedRoom( page );
			const edge = 'top' === position ? room.top : room.bottom;
			const other = 'top' === position ? room.bottom : room.top;

			expect( edge ).not.toBe( '' );

			// Sub-pixel: the bar's height is fractional and the reservation is
			// written from the same measurement, so this is a rounding tolerance
			// rather than a fudge factor.
			expect( Number.parseFloat( edge ) ).toBeCloseTo( box.height, 0 );

			expect( other ).toBe(
				'',
				'Only the edge the bar is against may be reserved. Writing the other one freezes whatever the page had there.'
			);
		} );
	}

	test( 'closing the bar gives the room back', async ( {
		page,
		requestUtils,
	} ) => {
		const slug = await createBanner( requestUtils, 'top', 'push' );

		await openBanner( page, slug );

		expect( ( await reservedRoom( page ) ).top ).not.toBe( '' );

		await page
			.locator( `[data-popkit-slug="${ slug }"] ${ CLOSE_BUTTON }` )
			.click();

		await expect(
			page.locator( `[data-popkit-slug="${ slug }"]` )
		).toBeHidden();

		expect( ( await reservedRoom( page ) ).top ).toBe(
			'',
			'A closed popup must leave no trace on an element it does not own.'
		);
	} );

	test( 'a bar that lies over the page reserves nothing', async ( {
		page,
		requestUtils,
	} ) => {
		const slug = await createBanner( requestUtils, 'top', 'overlay' );

		await openBanner( page, slug );

		expect( await reservedRoom( page ) ).toEqual( { top: '', bottom: '' } );
	} );
} );
