/**
 * Stopping and restoring embedded media.
 *
 * The browser-level question — does a video actually stop making noise — is not
 * answerable here and is not what this file is for. What is answerable, and what
 * every bug in this module would be made of, is the mechanics: which element is
 * in the document afterwards, which attributes it carries, and whether the
 * original node survived. A frame that is still the same node is a frame whose
 * browsing context was never destroyed, and a browsing context that was never
 * destroyed is one that is still playing.
 *
 * `tests/e2e/embeds.spec.js` covers the part that needs a real browser,
 * including the session-history assertion that is the whole reason this module
 * replaces elements instead of assigning to `src`.
 *
 * @see src/frontend/media.js
 */

/* global describe, it, expect, beforeEach, jest */

import { restoreMedia, stopMedia } from '../../src/frontend/media.js';

/** Address the fixtures embed. */
const SRC = 'https://www.youtube.com/embed/UhnuGj8Ap8Q?feature=oembed';

/** Where a stopped frame parks its address. */
const PARKED = 'data-popkit-src';

/**
 * Builds a popup root holding the given content.
 *
 * @param {string} markup Inner HTML.
 * @return {HTMLElement} Detached-but-appended popup root.
 */
function popup( markup ) {
	const root = document.createElement( 'div' );

	root.className = 'popkit-popup';
	root.insertAdjacentHTML( 'afterbegin', markup );
	document.body.appendChild( root );

	return root;
}

/**
 * The single iframe inside a root.
 *
 * @param {HTMLElement} root Popup root.
 * @return {HTMLIFrameElement} The frame.
 */
const frameIn = ( root ) => root.querySelector( 'iframe' );

describe( 'stopping embedded media', () => {
	beforeEach( () => {
		document.body.replaceChildren();
	} );

	it( 'parks the address and leaves no src for the frame to keep playing', () => {
		const root = popup(
			`<div class="popkit-popup__content"><p><iframe src="${ SRC }" width="500" height="281"></iframe></p></div>`
		);

		stopMedia( root );

		const frame = frameIn( root );

		expect( frame.hasAttribute( 'src' ) ).toBe( false );
		expect( frame.getAttribute( PARKED ) ).toBe( SRC );
	} );

	it( 'replaces the node rather than navigating it', () => {
		const root = popup(
			`<div class="popkit-popup__content"><iframe src="${ SRC }"></iframe></div>`
		);
		const before = frameIn( root );

		stopMedia( root );

		/*
		 * The load-bearing assertion of this file. Assigning to `src` would leave
		 * this the same node — and would cost a session-history entry every time.
		 * A different node means the original browsing context is gone, which is
		 * what actually stops playback.
		 */
		expect( frameIn( root ) ).not.toBe( before );
		expect( before.isConnected ).toBe( false );
	} );

	it( 'keeps every other attribute the author or the provider set', () => {
		const root = popup(
			`<div class="popkit-popup__content"><iframe src="${ SRC }" width="500" height="281" ` +
				'title="Babies Try Lemons" allowfullscreen loading="lazy" ' +
				'class="custom" allow="autoplay; encrypted-media"></iframe></div>'
		);

		stopMedia( root );

		const frame = frameIn( root );

		expect( frame.getAttribute( 'width' ) ).toBe( '500' );
		expect( frame.getAttribute( 'height' ) ).toBe( '281' );
		expect( frame.getAttribute( 'title' ) ).toBe( 'Babies Try Lemons' );
		expect( frame.getAttribute( 'loading' ) ).toBe( 'lazy' );
		expect( frame.getAttribute( 'class' ) ).toBe( 'custom' );
		expect( frame.getAttribute( 'allow' ) ).toBe(
			'autoplay; encrypted-media'
		);
		expect( frame.hasAttribute( 'allowfullscreen' ) ).toBe( true );
	} );

	it( 'pauses native media instead of replacing it', () => {
		const root = popup(
			'<div class="popkit-popup__content"><video></video><audio></audio></div>'
		);

		const video = root.querySelector( 'video' );
		const audio = root.querySelector( 'audio' );

		// jsdom does not implement playback, so the method is the observable.
		video.pause = jest.fn();
		audio.pause = jest.fn();

		stopMedia( root );

		expect( video.pause ).toHaveBeenCalledTimes( 1 );
		expect( audio.pause ).toHaveBeenCalledTimes( 1 );

		// Still the same nodes: an element that can be paused is not replaced,
		// so the playhead stays where the visitor left it.
		expect( root.querySelector( 'video' ) ).toBe( video );
		expect( root.querySelector( 'audio' ) ).toBe( audio );
	} );

	it( 'stops every embed in the popup, not just the first', () => {
		const root = popup(
			'<div class="popkit-popup__content">' +
				`<iframe src="${ SRC }"></iframe>` +
				'<iframe src="https://player.vimeo.com/video/1084537"></iframe>' +
				'</div>'
		);

		stopMedia( root );

		const parked = [ ...root.querySelectorAll( 'iframe' ) ].map(
			( frame ) => frame.getAttribute( PARKED )
		);

		expect( parked ).toEqual( [
			SRC,
			'https://player.vimeo.com/video/1084537',
		] );
		expect( root.querySelectorAll( 'iframe[src]' ) ).toHaveLength( 0 );
	} );

	it( 'is idempotent, because several close paths can race', () => {
		const root = popup(
			`<div class="popkit-popup__content"><iframe src="${ SRC }"></iframe></div>`
		);

		stopMedia( root );

		const once = frameIn( root );

		stopMedia( root );

		// Nothing left to match, so the second call is not another replacement —
		// which is what stops a doubled close from losing the parked address.
		expect( frameIn( root ) ).toBe( once );
		expect( frameIn( root ).getAttribute( PARKED ) ).toBe( SRC );
	} );

	it( 'leaves a popup with no media entirely alone', () => {
		const root = popup(
			'<div class="popkit-popup__content"><p>Sale ends today.</p></div>'
		);
		const before = root.innerHTML;

		stopMedia( root );
		restoreMedia( root );

		expect( root.innerHTML ).toBe( before );
	} );
} );

describe( 'restoring embedded media', () => {
	beforeEach( () => {
		document.body.replaceChildren();
	} );

	it( 'puts the address back and clears the parking attribute', () => {
		const root = popup(
			`<div class="popkit-popup__content"><iframe src="${ SRC }" width="500"></iframe></div>`
		);

		stopMedia( root );
		restoreMedia( root );

		const frame = frameIn( root );

		expect( frame.getAttribute( 'src' ) ).toBe( SRC );
		expect( frame.hasAttribute( PARKED ) ).toBe( false );
		expect( frame.getAttribute( 'width' ) ).toBe( '500' );
	} );

	it( 'does nothing to a popup opening for the first time', () => {
		const root = popup(
			`<div class="popkit-popup__content"><iframe src="${ SRC }"></iframe></div>`
		);
		const before = frameIn( root );

		restoreMedia( root );

		// Never stopped, so nothing carries the parked address and the
		// server-rendered frame is left exactly as it was — not reloaded.
		expect( frameIn( root ) ).toBe( before );
		expect( frameIn( root ).getAttribute( 'src' ) ).toBe( SRC );
	} );

	it( 'survives repeated open and close cycles', () => {
		const root = popup(
			`<div class="popkit-popup__content"><iframe src="${ SRC }" title="keep me"></iframe></div>`
		);

		for ( let cycle = 0; cycle < 3; cycle++ ) {
			stopMedia( root );

			expect( frameIn( root ).hasAttribute( 'src' ) ).toBe( false );

			restoreMedia( root );

			expect( frameIn( root ).getAttribute( 'src' ) ).toBe( SRC );
		}

		expect( frameIn( root ).getAttribute( 'title' ) ).toBe( 'keep me' );
		expect( root.querySelectorAll( 'iframe' ) ).toHaveLength( 1 );
	} );
} );
