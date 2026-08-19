<?php
/**
 * Integration tests for per-popup appearance overrides.
 *
 * Colors, border, corner rounding, font and text size, plus the `lower_third`
 * banner position.
 *
 * ## Why the color tests are the important ones
 *
 * Everything else an author can customize is a step on a scale — `thick`,
 * `large` — so what reaches the page is a token this plugin defines and nothing
 * an author types is ever parsed as CSS. Colors cannot work that way: a color
 * has no scale to be a step on, so it travels as a literal and is printed into a
 * `style` attribute.
 *
 * That makes `Meta::sanitize_color()` the only thing standing between stored
 * post meta and a CSS injection, and `esc_attr()` does not help — it escapes the
 * quote that would end the attribute, not the semicolon that would end the
 * declaration. So the rejection cases below are not defensive padding; they are
 * the feature's security boundary, asserted directly.
 *
 * @package Popkit
 */

use Popkit\Meta;
use Popkit\Post_Type;
use Popkit\Renderer;

/**
 * Integration coverage for display customization.
 */
final class Test_Popkit_Display_Customization extends WP_UnitTestCase {

	/**
	 * A popup with no overrides emits none of the customization hooks.
	 *
	 * The compatibility guarantee: every override defaults to "leave the theme
	 * alone", so a popup authored before this feature existed renders exactly as
	 * it did.
	 *
	 * @return void
	 */
	public function test_an_uncustomized_popup_emits_no_overrides() {
		$html = $this->render( array() );

		$this->assertStringNotContainsString( 'style=', $html, 'No color override means no style attribute at all.' );
		$this->assertStringNotContainsString( 'data-popkit-radius', $html );
		$this->assertStringNotContainsString( 'data-popkit-font', $html );
		$this->assertStringNotContainsString( 'data-popkit-border-width', $html );
	}

	/**
	 * Chosen colors reach the tokens the shipped themes set.
	 *
	 * Feeding the same tokens is what makes an override work everywhere without a
	 * parallel set of rules: one declaration reads `--popkit-surface` and does not
	 * care whether a theme or an author put the value there.
	 *
	 * @return void
	 */
	public function test_colors_are_emitted_as_the_theme_tokens() {
		$html = $this->render(
			array(
				'custom_background'   => '#102030',
				'custom_text'         => '#ffffff',
				'custom_accent'       => '#ffcc00',
				'custom_border_color' => '#abc',
			)
		);

		$style = $this->root_attribute( $html, 'style' );

		$this->assertStringContainsString( '--popkit-surface:#102030', $style );
		$this->assertStringContainsString( '--popkit-on-surface:#ffffff', $style );
		$this->assertStringContainsString( '--popkit-accent:#ffcc00', $style );
		$this->assertStringContainsString( '--popkit-border:#abc', $style, 'Three-digit hex is valid CSS and is kept.' );
	}

	/**
	 * A color that is not a hex triplet is refused, not partially kept.
	 *
	 * Each of these is a real way to end a declaration and start another one. A
	 * refused color stores as empty, which the renderer reads as "use the theme"
	 * — falling back to a value whose contrast has actually been measured.
	 *
	 * @return void
	 */
	public function test_a_color_that_could_carry_css_is_refused() {
		$attacks = array(
			'#fff;position:fixed;inset:0',
			'red;background:url(https://example.com/x)',
			'url(javascript:alert(1))',
			'var(--anything)',
			'expression(alert(1))',
			'#ff',
			'rgb(0 0 0)',
		);

		foreach ( $attacks as $attack ) {
			$stored = Meta::sanitize_display( array( 'custom_background' => $attack ) );

			$this->assertSame(
				'',
				$stored['custom_background'],
				sprintf( 'A color of "%s" must be refused outright rather than trimmed to something plausible.', $attack )
			);
		}

		// And nothing reaches the page even if such a value is already in storage.
		$html = $this->render( array( 'custom_background' => '#fff;position:fixed' ) );

		$this->assertStringNotContainsString( 'position:fixed', $html, 'The renderer re-validates rather than trusting storage.' );
	}

	/**
	 * Scales become data attributes, and `inherit` becomes nothing.
	 *
	 * @return void
	 */
	public function test_scales_become_data_attributes() {
		$html = $this->render(
			array(
				'custom_border_width' => 'thick',
				'custom_radius'       => 'large',
				'custom_font'         => 'serif',
				'custom_font_size'    => 'inherit',
			)
		);

		$this->assertSame( 'thick', $this->root_attribute( $html, 'data-popkit-border-width' ) );
		$this->assertSame( 'large', $this->root_attribute( $html, 'data-popkit-radius' ) );
		$this->assertSame( 'serif', $this->root_attribute( $html, 'data-popkit-font' ) );
		$this->assertNull(
			$this->root_attribute( $html, 'data-popkit-font-size' ),
			'`inherit` is the absence of an override and earns no attribute.'
		);
	}

	/**
	 * A scale value outside the declared list falls back to the theme.
	 *
	 * @return void
	 */
	public function test_an_unknown_scale_value_is_refused() {
		$stored = Meta::sanitize_display( array( 'custom_radius' => 'enormous' ) );

		$this->assertSame( 'inherit', $stored['custom_radius'] );
	}

	/**
	 * A banner may be placed in the lower third; a modal may not.
	 *
	 * The position vocabulary is per layout, so a value belonging to the other
	 * layout is not something this layout can render.
	 *
	 * @return void
	 */
	public function test_lower_third_is_a_banner_position_only() {
		$banner = Meta::sanitize_display(
			array(
				'layout'   => 'banner',
				'position' => 'lower_third',
			)
		);

		$this->assertSame( 'lower_third', $banner['position'] );

		$modal = Meta::sanitize_display(
			array(
				'layout'   => 'modal',
				'position' => 'lower_third',
			)
		);

		$this->assertSame(
			'center',
			$modal['position'],
			'A modal cannot be a lower third, so it falls back to its own default.'
		);
	}

	/**
	 * The lower-third banner reaches the page as a position attribute.
	 *
	 * @return void
	 */
	public function test_a_lower_third_banner_renders_its_position() {
		$html = $this->render(
			array(
				'layout'   => 'banner',
				'position' => 'lower_third',
			)
		);

		$this->assertSame( 'lower_third', $this->root_attribute( $html, 'data-popkit-position' ) );
	}

	/**
	 * Inner spacing is a scale like the others, and reaches the spacing token.
	 *
	 * Asserted through the attribute rather than through CSS, because the
	 * stylesheet is what turns `x_large` into a length and this layer's whole job
	 * is to say which step was chosen. `none` is included deliberately: it is a
	 * real choice rather than the absence of one, so it must emit an attribute
	 * where `inherit` must not.
	 *
	 * @return void
	 */
	public function test_inner_spacing_becomes_a_data_attribute() {
		$this->assertSame(
			'x_large',
			$this->root_attribute( $this->render( array( 'custom_padding' => 'x_large' ) ), 'data-popkit-padding' )
		);

		$this->assertSame(
			'none',
			$this->root_attribute( $this->render( array( 'custom_padding' => 'none' ) ), 'data-popkit-padding' ),
			'Zero spacing is a choice an author made and has to be emitted. Treating it like `inherit` would silently give them the theme default instead.'
		);

		$this->assertNull(
			$this->root_attribute( $this->render( array( 'custom_padding' => 'inherit' ) ), 'data-popkit-padding' ),
			'`inherit` is the absence of an override and earns no attribute.'
		);
	}

	/**
	 * A bar pinned to an edge may ask the page to move out of its way.
	 *
	 * @return void
	 */
	public function test_a_bar_against_an_edge_can_push_the_page() {
		foreach ( Meta::REFLOW_POSITIONS as $position ) {
			$html = $this->render(
				array(
					'layout'   => 'banner',
					'position' => $position,
					'reflow'   => 'push',
				)
			);

			$this->assertSame(
				'push',
				$this->root_attribute( $html, 'data-popkit-reflow' ),
				sprintf( 'A banner at %s is against a viewport edge, so there is room to make.', $position )
			);
		}
	}

	/**
	 * A bar that lies over the page carries no attribute at all.
	 *
	 * The runtime reads the attribute's absence as "overlay", so emitting
	 * `data-popkit-reflow="overlay"` would be a second way to say the default —
	 * and every popup saved before the field existed says it the first way.
	 *
	 * @return void
	 */
	public function test_an_overlay_bar_emits_nothing() {
		$html = $this->render(
			array(
				'layout'   => 'banner',
				'position' => 'top',
				'reflow'   => 'overlay',
			)
		);

		$this->assertNull( $this->root_attribute( $html, 'data-popkit-reflow' ) );
	}

	/**
	 * A popup stored before the field existed renders as it always did.
	 *
	 * This is the case the other reflow tests cannot reach. They all go through
	 * `Meta::sanitize_display()`, which always produces a `reflow` key — but
	 * `get_post_meta()` returns what was *written*, and a popup saved by an
	 * earlier popkit has an array with no such key in it. The renderer therefore
	 * has to answer for a missing key without being handed a default first, which
	 * is exactly the path an upgrade takes on every existing banner on a site.
	 *
	 * Built by unsetting the key rather than by writing out an old array by hand,
	 * so this keeps testing the real shape as the rest of the display object
	 * changes.
	 *
	 * @return void
	 */
	public function test_a_banner_saved_before_the_field_existed_still_lies_over_the_page() {
		$display = Meta::default_display();

		$display['layout']   = 'banner';
		$display['position'] = 'top';

		unset( $display['reflow'] );

		$popup = get_post(
			self::factory()->post->create(
				array(
					'post_type'    => Post_Type::POST_TYPE,
					'post_status'  => 'publish',
					'post_title'   => 'Legacy banner',
					'post_content' => '<h2>Hello</h2>',
				)
			)
		);

		$this->assertArrayNotHasKey( 'reflow', $display, 'Fixture: the stored array must genuinely lack the key.' );
		$this->assertNull(
			$this->root_attribute( Renderer::render( $popup, $display ), 'data-popkit-reflow' ),
			'A banner with no stored reflow lies over the page, which is what it did before the setting existed. Any other answer moves somebody’s layout on upgrade.'
		);
	}

	/**
	 * A modal cannot push the page, and the refusal happens in storage.
	 *
	 * A modal is over the document by definition. Storing `push` against one
	 * would leave a setting that reads as active in the editor and does nothing
	 * at all in the browser, which is the failure mode this resolution exists to
	 * prevent — the same one `close_on_overlay_click` is forced off for.
	 *
	 * @return void
	 */
	public function test_a_modal_cannot_push_the_page() {
		$display = Meta::sanitize_display(
			array_merge(
				Meta::default_display(),
				array(
					'layout'   => 'modal',
					'position' => 'center',
					'reflow'   => 'push',
				)
			)
		);

		$this->assertSame( 'overlay', $display['reflow'], 'A modal resolves to overlay however it was submitted.' );
		$this->assertNull( $this->root_attribute( $this->render( array( 'reflow' => 'push' ) ), 'data-popkit-reflow' ) );
	}

	/**
	 * A lower-third bar cannot push the page either.
	 *
	 * It floats two thirds of the way down the viewport with clear space above
	 * and below, so there is no edge to reserve room at. Pushing would move the
	 * document without uncovering anything.
	 *
	 * @return void
	 */
	public function test_a_lower_third_bar_cannot_push_the_page() {
		$display = Meta::sanitize_display(
			array_merge(
				Meta::default_display(),
				array(
					'layout'   => 'banner',
					'position' => 'lower_third',
					'reflow'   => 'push',
				)
			)
		);

		$this->assertSame( 'overlay', $display['reflow'] );
		$this->assertNotContains(
			'lower_third',
			Meta::REFLOW_POSITIONS,
			'Fixture: this test is only meaningful while lower_third is not a pushable position.'
		);
	}

	/**
	 * Renders a popup with the given display overrides applied to the defaults.
	 *
	 * @param array<string, mixed> $display Display overrides.
	 * @return string Rendered markup.
	 */
	private function render( array $display ) {
		$popup = get_post(
			self::factory()->post->create(
				array(
					'post_type'    => Post_Type::POST_TYPE,
					'post_status'  => 'publish',
					'post_title'   => 'Appearance fixture',
					'post_content' => '<h2>Hello</h2>',
				)
			)
		);

		return Renderer::render( $popup, Meta::sanitize_display( array_merge( Meta::default_display(), $display ) ) );
	}

	/**
	 * Reads one attribute off the popup's root element.
	 *
	 * @param string $html      Rendered markup.
	 * @param string $attribute Attribute name.
	 * @return string|null Attribute value, or null when absent.
	 */
	private function root_attribute( $html, $attribute ) {
		$processor = new WP_HTML_Tag_Processor( $html );

		$this->assertTrue( $processor->next_tag(), 'The rendered popup has a root element.' );

		$value = $processor->get_attribute( $attribute );

		return is_string( $value ) ? $value : null;
	}
}
