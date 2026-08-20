/**
 * popkit — stopping embedded media when a popup closes.
 *
 * Closing a popup hides it. Hiding does not stop a video: a browser does not
 * pause a cross-origin iframe because it left the screen, so a YouTube or Vimeo
 * embed keeps playing, with audio, after the player it belongs to is gone and
 * the close button that dismissed it no longer exists. There is nothing left on
 * the page to press.
 *
 * WCAG 1.4.2 does not quite bite — the visitor started the audio deliberately,
 * so it is not "plays automatically" — but the guideline's whole subject is that
 * sound must have a control, and this is sound whose control was just taken
 * away. That is enough.
 *
 * ## Why the element is replaced rather than navigated
 *
 * The obvious implementation is `frame.src = frame.src`, and it is wrong in a
 * way that does not show up until somebody presses Back. A script-initiated
 * navigation of a nested browsing context appends to the joint session history.
 * Only the *initial* navigation of a newly inserted iframe replaces instead of
 * appending — so assigning `src` on an iframe already in the document costs one
 * history entry every time, and an open/close/open cycle costs three. The
 * visitor's Back button then walks through invisible states of a popup instead
 * of leaving the page.
 *
 * So the iframe is swapped for a fresh copy of itself. The clone is built
 * detached, its attributes are changed while nothing is watching, and a single
 * `replaceWith()` puts it in. Removing the original destroys the browsing
 * context that was playing — which is the actual stop, and it is unconditional:
 * it does not depend on the provider exposing a pause API, on `enablejsapi`
 * being in the URL, or on a `postMessage` handshake that YouTube and Vimeo spell
 * differently.
 *
 * ## Why the source is parked on the element
 *
 * In a data attribute, not in a module-level `Map` keyed by element. The element
 * does not survive: it is replaced, so its identity changes on every stop, and a
 * `Map` would be holding a key to a node that is no longer in the document. The
 * attribute travels with the clone because cloning copies attributes, which is
 * the same reason the clone needs no other bookkeeping.
 *
 * ## Native media is different and simpler
 *
 * `<video>` and `<audio>` have `pause()`, which stops playback without
 * destroying anything and leaves the playhead where the visitor left it. There
 * is no reason to be violent with an element that offers a method.
 *
 * ## Ordering matters, and the reason is this plugin's own stylesheet
 *
 * The responsive-embed rules in `frontend.css` select on `iframe[src*=…]`. An
 * iframe with no `src` matches none of them, loses its `aspect-ratio`, and
 * collapses to the 150px default box. Stopping media therefore happens *after*
 * the popup has been hidden and restoring happens *before* it is shown — so the
 * reflow is never on screen. `dialog.js` calls it in exactly those two places.
 *
 * @see src/frontend/dialog.js -> closePopup, openPopup
 * @see src/styles/frontend.css -> Media inside popup content
 */

/**
 * Where a stopped iframe keeps the address it will go back to.
 *
 * @type {string}
 */
const PARKED = 'data-popkit-src';

/**
 * Elements that can be paused rather than replaced.
 *
 * @type {string}
 */
const NATIVE = 'video, audio';

/**
 * Swaps an iframe for a detached copy carrying different attributes.
 *
 * Every attribute change happens before the clone is in the document, so the
 * browser sees one insertion and no navigation of an existing frame.
 *
 * @param {HTMLIFrameElement} frame   Frame to replace.
 * @param {string}            drop    Attribute to remove from the copy.
 * @param {string}            keep    Attribute to set on the copy.
 * @param {string}            address Value for that attribute.
 * @return {void}
 */
function swap( frame, drop, keep, address ) {
	const next = frame.cloneNode( false );

	next.removeAttribute( drop );
	next.setAttribute( keep, address );

	frame.replaceWith( next );
}

/**
 * Stops every embed inside a popup.
 *
 * Idempotent: a frame that has already been stopped has no `src` left to match,
 * so a second call finds nothing. That matters because a popup can be closed by
 * several paths at once — an explicit close racing a removal from the document —
 * and none of them should have to know whether another got there first.
 *
 * @param {HTMLElement} element Popup root.
 * @return {void}
 */
export function stopMedia( element ) {
	element.querySelectorAll( 'iframe[src]' ).forEach( ( frame ) => {
		swap( frame, 'src', PARKED, frame.getAttribute( 'src' ) );
	} );

	element.querySelectorAll( NATIVE ).forEach( ( media ) => {
		if ( 'function' === typeof media.pause ) {
			media.pause();
		}
	} );
}

/**
 * Puts back every embed this module stopped.
 *
 * Only frames carrying the parked address are touched, so a popup that was never
 * stopped — the first time it opens, when the server-rendered `src` is still in
 * place — is left exactly as the renderer wrote it.
 *
 * @param {HTMLElement} element Popup root.
 * @return {void}
 */
export function restoreMedia( element ) {
	element.querySelectorAll( `iframe[${ PARKED }]` ).forEach( ( frame ) => {
		swap( frame, PARKED, 'src', frame.getAttribute( PARKED ) );
	} );
}
