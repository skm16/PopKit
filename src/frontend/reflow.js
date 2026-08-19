/**
 * popkit — making room for a notification bar instead of laying it over the page.
 *
 * A banner is `position: fixed`, so by default it covers whatever is beneath it.
 * An author who picks "Move the page out of the way" is asking for the opposite:
 * the document should start below a top bar, or end above a bottom one, so
 * nothing is hidden. That is what this module does, and it is the whole of it.
 *
 * ## Why the browser has to do this
 *
 * The amount to move the page by is the bar's *rendered* height, which depends
 * on the visitor's viewport width, their font size, and how their browser wrapped
 * the author's text. The server knows none of that and must not try to: it emits
 * the same bytes to every visitor so the page stays cacheable
 * (`docs/CLAUDE.md` -> Cache safety). So the server stores a choice, writes it
 * into an attribute, and the measurement happens here.
 *
 * ## Padding on the root element, not margin
 *
 * The offset is applied as `padding` on `<html>`. `margin` is the obvious choice
 * and is wrong for one specific reason: the WordPress admin bar reserves its own
 * space with `html { margin-top: 32px !important }`. An inline style loses to
 * `!important`, so a margin-based push would silently do nothing at all for any
 * logged-in visitor — the single case a site owner is most likely to test with,
 * and the one where the bug would look like the feature simply not working.
 *
 * Padding does not collide with it: core's margin and this module's padding are
 * different properties on the same element, so they add rather than overwrite.
 *
 * They only add up to the *right* number because `frontend.css` seats a top bar
 * below the toolbar — `.admin-bar .popkit-popup--banner[data-popkit-position="top"]`.
 * Without that rule the bar would paint over the toolbar at y=0 while the
 * content it pushed started 32px lower, leaving a band of empty page between
 * them. This module measures and reserves; it does not decide where the bar
 * sits, and the two have to agree.
 *
 * ## Several bars can be open at once
 *
 * `openElements` in `dialog.js` is a Set, and only modals are exclusive — two
 * banners can be showing together, and both can be pushing. Contributions are
 * therefore kept per element and summed per edge. Tracking a single offset would
 * make the second bar overwrite the first's reservation and re-cover the content
 * the first one had just uncovered.
 *
 * ## What this deliberately does not do
 *
 * It does not animate. A push is a layout shift, and a *slow* layout shift is a
 * worse one — it moves what the visitor is reading for the length of the
 * transition rather than once, and it keeps re-running layout the whole time. The
 * bar itself still animates in; only the room made for it is instant.
 *
 * It also cannot move `position: fixed` furniture the theme owns. A theme's own
 * sticky header is positioned against the viewport, not against the document, so
 * it stays where it is and a top bar will overlap it. Nothing short of the bar
 * joining the normal document flow fixes that, and it cannot: the markup is
 * printed in the footer, and moving nodes around somebody's DOM to make a popup
 * fit is a larger promise than this plugin should make.
 */

/**
 * Root style property used for each position.
 *
 * A position that is not a key here cannot push — see
 * `Meta::REFLOW_POSITIONS`, which refuses to store the combination in the first
 * place. This map is the second of the two gates rather than the only one.
 *
 * A `Map` rather than an object literal, for the reason `src/editor/controls.js`
 * and `src/frontend/conditions/index.js` both give: the key arrives from stored
 * data — here, a `data-popkit-position` attribute read off the DOM — and a value
 * of `constructor` or `toString` finds nothing on a `Map` and something
 * inherited on an object. Nothing currently reaches this with such a value, and
 * the impact if it did would be an offset silently not applied rather than a
 * crash. It is a `Map` because a gate that is only accidentally airtight is the
 * kind that stops being so.
 *
 * @type {Map<string, string>}
 */
const EDGE = new Map( [
	[ 'top', 'paddingTop' ],
	[ 'bottom', 'paddingBottom' ],
] );

/**
 * The CSS name of each property, for removing it again.
 *
 * `style.removeProperty()` takes the hyphenated name where `style.paddingTop`
 * takes the camel one, and there is no reason to derive one from the other when
 * the list is two entries long.
 *
 * @type {Map<string, string>}
 */
const CSS_NAME = new Map( [
	[ 'paddingTop', 'padding-top' ],
	[ 'paddingBottom', 'padding-bottom' ],
] );

/**
 * How much room each open bar is reserving, keyed by the bar.
 *
 * @type {Map<Element, {edge: string, height: number}>}
 */
const reserved = new Map();

/**
 * The root's own inline padding before popkit touched it, or null when it has
 * not been touched.
 *
 * Captured as the *inline* strings so they can be put back exactly, and read
 * alongside the *computed* values, which are what the reservation is added to. A
 * theme that sets root padding in a stylesheet is therefore preserved rather
 * than overwritten, and one that sets it inline is restored byte for byte.
 *
 * @type {{inline: Object<string, string>, base: Object<string, number>}|null}
 */
let original = null;

/**
 * Watches open bars for a change of height.
 *
 * @type {ResizeObserver|null}
 */
let observer = null;

/**
 * Reads a computed length in pixels, treating anything unparseable as zero.
 *
 * @param {string} value Computed style value.
 * @return {number} Pixels.
 */
function pixels( value ) {
	const parsed = Number.parseFloat( value );

	return Number.isFinite( parsed ) ? parsed : 0;
}

/**
 * Captures the root's padding, once, before the first reservation is applied.
 *
 * @param {Element} root Document element.
 * @return {void}
 */
function capture( root ) {
	if ( original ) {
		return;
	}

	const computed = root.ownerDocument.defaultView.getComputedStyle( root );

	original = {
		inline: {
			paddingTop: root.style.paddingTop,
			paddingBottom: root.style.paddingBottom,
		},
		base: {
			paddingTop: pixels( computed.paddingTop ),
			paddingBottom: pixels( computed.paddingBottom ),
		},
	};
}

/**
 * Puts one padding property back exactly as it was found.
 *
 * Removing the declaration when there was no inline value, rather than writing
 * a number, is what hands the property back to the stylesheet. Leaving an inline
 * `0px` behind would look identical on a page whose root padding is zero — which
 * is nearly all of them — and would silently freeze a page whose root padding is
 * a `rem` or a percentage, so that it stopped responding to a resize.
 *
 * @param {Element} root     Document element.
 * @param {string}  property Camel-cased style property.
 * @return {void}
 */
function restoreProperty( root, property ) {
	const value = original.inline[ property ];

	if ( '' === value ) {
		root.style.removeProperty( CSS_NAME.get( property ) );

		return;
	}

	root.style[ property ] = value;
}

/**
 * Puts the root's padding back exactly as it was found.
 *
 * @param {Element} root Document element.
 * @return {void}
 */
function restore( root ) {
	if ( ! original ) {
		return;
	}

	Object.keys( original.inline ).forEach( ( property ) =>
		restoreProperty( root, property )
	);

	original = null;
}

/**
 * Writes the current total for every edge onto the root.
 *
 * Recomputed from the whole map rather than adjusted incrementally, so a bar
 * that resizes, or one that closes while another is still open, always lands on
 * the same answer as a fresh calculation.
 *
 * @param {Document} doc Owning document.
 * @return {void}
 */
function settle( doc ) {
	const root = doc.documentElement;

	if ( 0 === reserved.size ) {
		restore( root );

		return;
	}

	capture( root );

	const totals = { paddingTop: 0, paddingBottom: 0 };

	reserved.forEach( ( { edge, height } ) => {
		const property = EDGE.get( edge );

		if ( property ) {
			totals[ property ] += height;
		}
	} );

	Object.entries( totals ).forEach( ( [ property, total ] ) => {
		// An edge nobody is reserving at keeps whatever the page gave it. Writing
		// `base + 0` would be the same number today and the wrong one tomorrow:
		// it converts a stylesheet value into a frozen inline pixel length, so a
		// root padding expressed in `rem` or `%` stops tracking a resize for as
		// long as a bar at the *other* edge happens to be open.
		if ( 0 === total ) {
			restoreProperty( root, property );

			return;
		}

		root.style[ property ] = `${ original.base[ property ] + total }px`;
	} );
}

/**
 * Starts watching a bar, so a rewrap or a content change keeps its reservation
 * honest.
 *
 * A bar's height changes without anything closing and reopening: the visitor
 * rotates their phone and the text rewraps, or a font finishes loading. Without
 * this the page would keep the room reserved for the old height — too little,
 * and the bar covers content again; too much, and there is a visible gap.
 *
 * `ResizeObserver` has been in every browser this plugin supports since 2020. It
 * is still feature-detected, because the fallback is not "broken" but "the
 * reservation is correct at open time and does not follow a resize", which is a
 * much better outcome than a thrown error taking the rest of the runtime with
 * it.
 *
 * @param {Element} element Bar to watch.
 * @return {void}
 */
function watch( element ) {
	if ( 'function' !== typeof window.ResizeObserver ) {
		return;
	}

	if ( ! observer ) {
		observer = new window.ResizeObserver( ( entries ) => {
			// Taken from an entry rather than closed over, because this observer
			// outlives the bar that happened to create it: it is built once, on
			// the first reservation, and every later bar is added to the same
			// one. Closing over that first element would have the callback keep
			// referring to it long after it closed.
			let doc = null;
			let changed = false;

			entries.forEach( ( entry ) => {
				const entryReservation = reserved.get( entry.target );

				if ( ! entryReservation ) {
					return;
				}

				const height = entry.target.getBoundingClientRect().height;

				// Only settle on a real change. Reserving room can move a
				// scrollbar in or out, which changes the viewport width, which
				// can rewrap the bar — writing the same value back on every
				// notification would keep that exchange going.
				if ( height !== entryReservation.height ) {
					entryReservation.height = height;
					changed = true;
					doc = entry.target.ownerDocument;
				}
			} );

			if ( changed && doc ) {
				settle( doc );
			}
		} );
	}

	observer.observe( element );
}

/**
 * Stops watching a bar.
 *
 * @param {Element} element Bar to stop watching.
 * @return {void}
 */
function unwatch( element ) {
	if ( ! observer ) {
		return;
	}

	observer.unobserve( element );

	if ( 0 === reserved.size ) {
		observer.disconnect();
		observer = null;
	}
}

/**
 * Reserves room for a bar that has just been shown.
 *
 * Called after the element is visible, because a hidden element measures zero.
 * Anything that is not a pushing bar returns without touching the document.
 *
 * @param {Element} element Popup root that was just opened.
 * @return {void}
 */
export function reserveRoom( element ) {
	if ( ! element || 'function' !== typeof element.getAttribute ) {
		return;
	}

	if ( 'push' !== element.getAttribute( 'data-popkit-reflow' ) ) {
		return;
	}

	const edge = element.getAttribute( 'data-popkit-position' );

	if ( ! EDGE.has( edge ) ) {
		return;
	}

	reserved.set( element, {
		edge,
		height: element.getBoundingClientRect().height,
	} );

	settle( element.ownerDocument );
	watch( element );
}

/**
 * Releases the room a bar was holding.
 *
 * Safe to call for a popup that never reserved anything, which is most of them —
 * `dialog.js` calls it on every close rather than working out whether it needs
 * to, so that no path can close a bar and leave its reservation behind.
 *
 * @param {Element} element Popup root that was just closed.
 * @return {void}
 */
export function releaseRoom( element ) {
	if ( ! element || ! reserved.has( element ) ) {
		return;
	}

	const doc = element.ownerDocument;

	reserved.delete( element );
	unwatch( element );
	settle( doc );
}
