/**
 * Responsive video embeds inside a popup.
 *
 * The subject is CSS, so the assertions are geometric. Every one of them reads a
 * rendered bounding box out of a real browser and compares it against the box it
 * had to fit into — none of them checks that a class or an attribute is present,
 * because the defect this file exists for produced perfectly correct markup and
 * the wrong layout.
 *
 * ## What was actually broken
 *
 * An oEmbed'd YouTube video arrives as `<iframe width="500" height="281">`. The
 * default modal's content box is 444px wide — 32rem of dialog, less 1.5rem of
 * padding and the 44px column reserved for the close button — so the video
 * overflowed it by 56px. `overflow: auto` on `.popkit-popup__content` turned that
 * into a horizontal scrollbar across a cropped video, on a scroll container that
 * has no tab stop of its own.
 *
 * ## Why the fixtures carry raw iframes rather than URLs
 *
 * The real authoring path is a bare URL that `WP_Embed::autoembed()` resolves
 * against the provider's oEmbed endpoint at render time. Reproducing that here
 * would put a live call to youtube.com on the critical path of the test suite,
 * which is a flake waiting to happen and, on a machine without network, a
 * guaranteed failure.
 *
 * So the fixtures are the *output* of that resolution, copied from what the
 * providers actually returned — YouTube `500x281`, Vimeo `640x360`, both with
 * their real `src` shapes and their real attribute sets. That is the markup the
 * stylesheet has to cope with, and it is what an author with `unfiltered_html`
 * can paste directly in any case.
 *
 * The provider requests are then intercepted, so no test in this file touches the
 * network. Interception does not weaken anything: the rules key on the `src`
 * attribute and the layout of an iframe does not depend on what loaded inside it.
 *
 * ## The control case is load bearing
 *
 * `an embed that is not a video keeps its own shape` is the test that stops the
 * fix from being "force 16:9 onto every iframe". Without it, a rule that
 * deformed every Twitter, Spotify and Maps embed in the plugin's install base
 * would pass this file completely.
 */

const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

/** REST collection for the popup post type. */
const POPUP_PATH = '/wp/v2/popkit_popup';

/** The clean fixture page, for the reason `reflow.spec.js` gives. */
const PAGE_SLUG = 'popkit-e2e-clean';

/** Popup content box. */
const CONTENT = '.popkit-popup__content';

/**
 * 16:9, and how far from it a measurement may land.
 *
 * The tolerance is for subpixel layout, not for a different ratio: YouTube's own
 * 500x281 is 1.7794 rather than 1.7778, so anything tighter than this would be
 * asserting that the provider rounds the way we do.
 */
const RATIO = 16 / 9;
const RATIO_TOLERANCE = 0.03;

/**
 * The banner allowances from `frontend.css`, as fractions of the viewport height.
 *
 * Duplicated from the stylesheet deliberately. A test that read the token back
 * out of `getComputedStyle` would pass whatever value the stylesheet happened to
 * hold, including zero — these are the numbers the design committed to, written
 * down a second time so that changing one of them has to be deliberate.
 */
const BANNER_MAX_VH = 0.4;
const LOWER_THIRD_MAX_VH = 0.24;

/**
 * Ids created here, removed in `afterEach`.
 *
 * @type {number[]}
 */
const created = [];

/**
 * Real oEmbed output, as the providers returned it.
 *
 * @type {Object<string, string>}
 */
const IFRAMES = {
	youtube:
		'<iframe loading="lazy" title="Babies Try Lemons" width="500" height="281" ' +
		'src="https://www.youtube.com/embed/UhnuGj8Ap8Q?feature=oembed" frameborder="0" ' +
		'allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" ' +
		'referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>',
	vimeo:
		'<iframe src="https://player.vimeo.com/video/1084537?app_id=122963" width="640" height="360" ' +
		'frameborder="0" allow="autoplay; fullscreen; picture-in-picture" ' +
		'referrerpolicy="strict-origin-when-cross-origin" title="Big Buck Bunny"></iframe>',

	/*
	 * Not a video, and not 16:9. A calendar embed is the shape of every
	 * non-video provider: it has a size it means, and forcing a video's ratio
	 * onto it would be a regression rather than a fix.
	 *
	 * Deliberately wider than the 444px content box. At 400px it would fit
	 * unaided, and the `max-width` rule that bounds every embed could be deleted
	 * without this test noticing.
	 */
	other:
		'<iframe src="https://example.com/embed/calendar" width="600" height="600" ' +
		'title="A calendar" frameborder="0"></iframe>',
};

/**
 * Publishes a popup carrying one embed, opening on page load.
 *
 * @param {Object} requestUtils Playwright fixture.
 * @param {string} slug         Popup slug.
 * @param {string} markup       Content HTML.
 * @param {Object} display      Display overrides.
 * @return {Promise<string>} The slug.
 */
const createEmbedPopup = async ( requestUtils, slug, markup, display ) => {
	const popup = await requestUtils.rest( {
		method: 'POST',
		path: POPUP_PATH,
		data: {
			title: slug,
			slug,
			status: 'publish',
			content: markup,
			meta: {
				_popkit_conditions: { groups: [] },
				_popkit_triggers: [
					{ type: 'page_load', values: { delay_ms: 0 } },
				],
				_popkit_display: {
					layout: 'modal',
					theme: 'light',
					size: 'medium',
					position: 'center',

					// Geometry only. A popup that is still moving reports a box
					// that depends on when it was asked for one.
					animation: 'none',
					overlay: false,
					close_on_overlay_click: false,
					...display,
				},
			},
		},
	} );

	created.push( popup.id );

	return slug;
};

/**
 * Serves every provider request locally, so no test here reaches the network.
 *
 * @param {Object} page Playwright page.
 * @return {Promise<void>}
 */
const stubProviders = async ( page ) => {
	await page.route(
		( url ) =>
			[ 'www.youtube.com', 'player.vimeo.com', 'example.com' ].includes(
				url.hostname
			),
		( route ) =>
			route.fulfill( {
				status: 200,
				contentType: 'text/html',
				body: '<!doctype html><title>stub</title>',
			} )
	);
};

/**
 * Opens the fixture page and waits for the popup to be painted.
 *
 * @param {Object} page Playwright page.
 * @param {string} slug Popup slug.
 * @return {Promise<Object>} Locator for the iframe.
 */
const openWithEmbed = async ( page, slug ) => {
	await stubProviders( page );
	await page.goto( `/${ PAGE_SLUG }/` );

	const frame = page.locator(
		`[data-popkit-slug="${ slug }"] ${ CONTENT } iframe`
	);

	await expect( frame ).toBeVisible();

	return frame;
};

/**
 * Reads the content box's own scroll geometry.
 *
 * `scrollWidth > clientWidth` is the machine-readable form of "this overflowed",
 * and it is what the bug produced. Measuring the iframe alone would not catch a
 * regression that made the video fit while something else in the box did not.
 *
 * @param {Object} page Playwright page.
 * @param {string} slug Popup slug.
 * @return {Promise<{scrollWidth: number, clientWidth: number}>} Geometry.
 */
const contentOverflow = ( page, slug ) =>
	page.evaluate(
		( [ selector, content ] ) => {
			const box = document
				.querySelector( selector )
				.querySelector( content );

			return {
				scrollWidth: box.scrollWidth,
				clientWidth: box.clientWidth,
			};
		},
		[ `[data-popkit-slug="${ slug }"]`, CONTENT ]
	);

test.describe( 'responsive video embeds', () => {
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

	for ( const provider of [ 'youtube', 'vimeo' ] ) {
		test( `a ${ provider } embed fits the modal and keeps 16:9`, async ( {
			page,
			requestUtils,
		} ) => {
			const slug = await createEmbedPopup(
				requestUtils,
				`embed-modal-${ provider }`,
				IFRAMES[ provider ],
				{}
			);

			const frame = await openWithEmbed( page, slug );
			const box = await frame.boundingBox();
			const overflow = await contentOverflow( page, slug );

			// The regression itself: 500px of video in a 444px box.
			expect(
				box.width,
				'the video is no wider than the box it sits in'
			).toBeLessThanOrEqual( overflow.clientWidth + 1 );

			expect(
				overflow.scrollWidth,
				'the content box has nothing to scroll sideways'
			).toBeLessThanOrEqual( overflow.clientWidth );

			// And it is a video rather than a letterbox slot: without an explicit
			// `aspect-ratio` an iframe with `height: auto` collapses to 150px.
			expect(
				box.width / box.height,
				`the ratio is 16:9, not ${ box.width }x${ box.height }`
			).toBeCloseTo( RATIO, 1 );

			expect(
				Math.abs( box.width / box.height - RATIO ),
				'and it is 16:9 to within subpixel tolerance'
			).toBeLessThan( RATIO_TOLERANCE );
		} );
	}

	test( 'an embed that is not a video keeps its own shape', async ( {
		page,
		requestUtils,
	} ) => {
		const slug = await createEmbedPopup(
			requestUtils,
			'embed-modal-other',
			IFRAMES.other,
			{}
		);

		const frame = await openWithEmbed( page, slug );
		const box = await frame.boundingBox();
		const overflow = await contentOverflow( page, slug );

		// Still bounded — every embed gets that much. This one is 600px wide in
		// a 444px box, so the bound is doing the work rather than the fixture.
		expect(
			overflow.scrollWidth,
			'a non-video embed does not overflow either'
		).toBeLessThanOrEqual( overflow.clientWidth );

		expect(
			box.width,
			'it was clamped to the box rather than left at its natural 600px'
		).toBeLessThanOrEqual( overflow.clientWidth + 1 );

		// But not reshaped. Bounding an embed and imposing a shape on it are
		// different things, and only the first is ours to do.
		const ratio = await frame.evaluate(
			( node ) => window.getComputedStyle( node ).aspectRatio
		);

		expect(
			ratio,
			'no aspect-ratio is imposed on an embed we did not recognise'
		).toBe( 'auto' );

		expect(
			Math.abs( box.width / box.height - RATIO ),
			'and it certainly did not come back 16:9'
		).toBeGreaterThan( RATIO_TOLERANCE );
	} );

	for ( const [ position, fraction ] of [
		[ 'top', BANNER_MAX_VH ],
		[ 'lower_third', LOWER_THIRD_MAX_VH ],
	] ) {
		test( `a video in a ${ position } bar is capped, not full width`, async ( {
			page,
			requestUtils,
		} ) => {
			const slug = await createEmbedPopup(
				requestUtils,
				`embed-banner-${ position }`,
				IFRAMES.youtube,
				{ layout: 'banner', position }
			);

			const frame = await openWithEmbed( page, slug );
			const box = await frame.boundingBox();
			const viewport = page.viewportSize();
			const allowance = viewport.height * fraction;

			/*
			 * The point of the cap. A bar spans the viewport, so an uncapped 16:9
			 * video is as tall as the viewport is wide divided by 1.78 — at
			 * 1280px that is 720px of "notification bar".
			 */
			expect(
				box.height,
				`the video is within ${ Math.round(
					fraction * 100
				) }vh of the viewport`
			).toBeLessThanOrEqual( allowance + 1 );

			// Capped by shrinking the width, so the shape survives the cap.
			expect(
				Math.abs( box.width / box.height - RATIO ),
				'and the cap did not distort it'
			).toBeLessThan( RATIO_TOLERANCE );

			expect(
				box.width,
				'the video still has a usable width'
			).toBeGreaterThan( 0 );
		} );
	}

	test( 'closing a popup stops the video, and reopening puts it back', async ( {
		page,
		requestUtils,
	} ) => {
		const slug = await createEmbedPopup(
			requestUtils,
			'embed-stops-on-close',
			IFRAMES.youtube,
			{}
		);

		const frame = await openWithEmbed( page, slug );
		const root = page.locator( `[data-popkit-slug="${ slug }"]` );

		await expect( frame ).toHaveAttribute( 'src', /youtube\.com/ );

		await root.locator( '[data-popkit-close]' ).click();
		await expect( root ).toBeHidden();

		/*
		 * Hiding the popup does not stop a cross-origin player — the browser has
		 * no reason to care that its container went away. What stops it is the
		 * browsing context being destroyed, and the observable consequence of
		 * that is a frame with nowhere to point.
		 */
		const stopped = page.locator( `[data-popkit-slug="${ slug }"] iframe` );

		await expect(
			stopped,
			'the frame that was playing has no src left'
		).not.toHaveAttribute( 'src', /./ );

		await expect(
			stopped,
			'and the address it will go back to was kept'
		).toHaveAttribute( 'data-popkit-src', /youtube\.com\/embed/ );

		// Reopening has to give the author back what they published, rather than
		// an empty box where the video used to be.
		await page.evaluate( ( name ) => window.popkit.open( name ), slug );
		await expect( root ).toBeVisible();

		const reopened = page.locator(
			`[data-popkit-slug="${ slug }"] iframe`
		);

		await expect(
			reopened,
			'the video is back after reopening'
		).toHaveAttribute( 'src', /youtube\.com\/embed/ );

		// And still laid out: the responsive rules key on `src`, so a restore
		// that forgot it would leave a correctly-sourced frame 150px tall.
		const box = await reopened.boundingBox();

		expect(
			Math.abs( box.width / box.height - RATIO ),
			'and still 16:9 rather than collapsed'
		).toBeLessThan( RATIO_TOLERANCE );
	} );

	test( 'stopping a video costs the visitor no browser history', async ( {
		page,
		requestUtils,
	} ) => {
		const slug = await createEmbedPopup(
			requestUtils,
			'embed-history',
			IFRAMES.youtube,
			{}
		);

		await openWithEmbed( page, slug );

		const root = page.locator( `[data-popkit-slug="${ slug }"]` );
		const depth = () => page.evaluate( () => window.history.length );
		const before = await depth();

		/*
		 * The reason this module replaces the element instead of assigning to
		 * `src`. A script-initiated navigation of a nested browsing context
		 * appends to the joint session history; only the first navigation of a
		 * freshly inserted iframe replaces. So the obvious implementation costs
		 * an entry per transition, and the visitor's Back button starts walking
		 * through invisible popup states instead of leaving the page.
		 *
		 * Two full cycles, because one entry is easy to miss and four is not.
		 */
		for ( let cycle = 0; cycle < 2; cycle++ ) {
			await root.locator( '[data-popkit-close]' ).click();
			await expect( root ).toBeHidden();

			await page.evaluate( ( name ) => window.popkit.open( name ), slug );
			await expect( root ).toBeVisible();
		}

		expect(
			await depth(),
			'two open/close cycles added nothing to the session history'
		).toBe( before );
	} );

	test( 'the bar itself stays a bar', async ( { page, requestUtils } ) => {
		const slug = await createEmbedPopup(
			requestUtils,
			'embed-banner-height',
			IFRAMES.youtube,
			{ layout: 'banner', position: 'top' }
		);

		await openWithEmbed( page, slug );

		const bar = page.locator( `[data-popkit-slug="${ slug }"]` );
		const box = await bar.boundingBox();
		const viewport = page.viewportSize();

		/*
		 * Measured on the bar rather than the video, because the padding and the
		 * close button's floor are part of what the visitor sees. Half the
		 * viewport is the line between "a bar with a video in it" and "a video
		 * that has taken over the page" — uncapped, this measured 720px of an
		 * 800px viewport.
		 */
		expect(
			box.height,
			'a bar carrying a video is still less than half the screen'
		).toBeLessThan( viewport.height / 2 );
	} );
} );
