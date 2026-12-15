/*
 * SonarQube JavaScript Plugin
 * Copyright (C) SonarSource Sàrl
 * mailto:info AT sonarsource DOT com
 *
 * You can redistribute and/or modify this program under the terms of
 * the Sonar Source-Available License Version 1, as published by SonarSource Sàrl.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the Sonar Source-Available License for more details.
 *
 * You should have received a copy of the Sonar Source-Available License
 * along with this program; if not, see https://sonarsource.com/license/ssal/
 */
import { rule } from './index.js';
import { rules } from '../external/a11y.js';
import { NoTypeCheckingRuleTester } from '../../../../tests/jsts/tools/testers/rule-tester.js';
import { describe, it } from 'node:test';

const upstreamRule = rules['prefer-tag-over-role'];

// Sentinel: verify that the upstream ESLint rule still raises on the patterns our decorator fixes.
// If this test starts failing (i.e., the upstream rule no longer reports these patterns),
// it signals that the decorator can be safely removed.
describe('S6819 upstream sentinel', () => {
  it('upstream prefer-tag-over-role raises on listbox/option patterns that decorator suppresses', () => {
    const ruleTester = new NoTypeCheckingRuleTester();
    ruleTester.run('prefer-tag-over-role', upstreamRule, {
      valid: [],
      invalid: [
        // listbox/option composite — suppressed by decorator, raised by upstream
        { code: `<div role="listbox"><div role="option">Item</div></div>`, errors: 2 },
        // ul/li listbox/option — suppressed by decorator, raised by upstream
        { code: `<ul role="listbox"><li role="option">Item</li></ul>`, errors: 2 },
        // grouped listbox — suppressed by decorator, raised by upstream
        {
          code: `<div role="listbox"><ul role="group"><li role="option">Item</li></ul></div>`,
          errors: 3,
        },
        {
          code: `<section role="listbox"><div role="group"><div role="option">Item</div></div></section>`,
          errors: 3,
        },
        {
          code: `<div role="listbox"><div role="group">{items.map(item => <div role="option">{item}</div>)}</div></div>`,
          errors: 3,
        },
      ],
    });
  });

  it('upstream prefer-tag-over-role raises on svg role="img" with accessible labels that decorator suppresses', () => {
    const ruleTester = new NoTypeCheckingRuleTester();
    ruleTester.run('prefer-tag-over-role', upstreamRule, {
      valid: [],
      invalid: [
        // svg role="img" with aria-label — suppressed by decorator, raised by upstream
        { code: `<svg role="img" aria-label="Arrow Down"><path d="M12 4v16"/></svg>`, errors: 1 },
        // svg role="img" with aria-labelledby — suppressed by decorator, raised by upstream
        {
          code: `<svg role="img" aria-labelledby="icon-title"><title id="icon-title">Icon</title></svg>`,
          errors: 1,
        },
        // svg role="img" with <title> child — suppressed by decorator, raised by upstream
        { code: `<svg role="img"><title>Settings</title><path d="M10 10"/></svg>`, errors: 1 },
      ],
    });
  });

  it('upstream prefer-tag-over-role raises on combobox patterns that decorator suppresses', () => {
    const ruleTester = new NoTypeCheckingRuleTester();
    ruleTester.run('prefer-tag-over-role', upstreamRule, {
      valid: [],
      invalid: [
        {
          code: `<div role="combobox" tabIndex={0} aria-haspopup="listbox" aria-controls="choices" aria-expanded={isOpen}>Filter</div>`,
          errors: 1,
        },
        // select-only combobox (no text input descendant) — suppressed by decorator, raised by upstream
        {
          code: `<div role="combobox" aria-haspopup="listbox" aria-controls="choices" aria-expanded={isOpen}>Selected</div>`,
          errors: 1,
        },
        // combobox declaring popup ownership via aria-owns — suppressed by decorator, raised by upstream
        {
          code: `<div role="combobox" aria-owns="choices" aria-expanded={isOpen}>Selected</div>`,
          errors: 1,
        },
      ],
    });
  });
});

describe('S6819', () => {
  it('should not flag custom components', () => {
    const ruleTester = new NoTypeCheckingRuleTester();

    ruleTester.run('prefer-tag-over-role - custom components', rule, {
      valid: [
        {
          // Custom component from community ticket - should NOT be flagged
          code: `<mat-card role="region" aria-labelledby="reportsHeading" appearance="outlined">content</mat-card>`,
        },
        {
          // Another custom component
          code: `<my-component role="navigation">content</my-component>`,
        },
        {
          // Custom component with hyphen
          code: `<custom-button role="button">Click</custom-button>`,
        },
        {
          // Section with region role is valid (element already matches)
          code: `<section role="region">content</section>`,
        },
        {
          // Nav with navigation role is valid (element already matches)
          code: `<nav role="navigation">content</nav>`,
        },
      ],
      invalid: [],
    });
  });

  // Test for JS-1101: role="img" flagged on non-image visual content and containers
  // These tests demonstrate false positives that occur when role="img" is used on
  // div/span elements containing children or using CSS background-image.
  // <img> is a void element that cannot contain children and uses src attribute (not CSS).
  it('should not flag role="img" on containers with children or CSS background-image', () => {
    const ruleTester = new NoTypeCheckingRuleTester();

    ruleTester.run('prefer-tag-over-role - role img patterns', rule, {
      valid: [
        // Pattern 1a: role="img" with emoji text content
        // <img> is a void element that cannot contain children
        // role="img" with aria-label is the recommended accessibility pattern for emojis
        {
          code: `
            <span role="img" aria-label="computer">
              💻
            </span>
          `,
        },
        // Pattern 1b: role="img" with plain text content (initials)
        // Container displays text as visual representation of a person
        {
          code: `<span role="img" aria-label="John Doe">JD</span>`,
        },
        // Pattern 2: role="img" with icon component as child
        // <img> cannot contain children, so role="img" on a wrapper is correct
        {
          code: `
            <span role="img" aria-label="avatar" className="avatar-icon">
              {icon}
            </span>
          `,
        },
        // Pattern 3: role="img" with initials/text content
        // Container displays calculated text (initials), not an image file
        {
          code: `
            <span role="img" aria-label={name} className="avatar-initials">
              {getInitials(name)}
            </span>
          `,
        },
        // Pattern 4a: role="img" with CSS backgroundImage style (template literal)
        // <img> uses src attribute, not CSS background-image
        {
          code: `
            <div
              role="img"
              aria-label={alt}
              style={{ backgroundImage: \`url(\${url})\` }}
            />
          `,
        },
        // Pattern 4b: role="img" with CSS backgroundImage style (literal string)
        {
          code: `
            <div
              role="img"
              aria-label="cover image"
              style={{ backgroundImage: 'url(/images/cover.png)' }}
            />
          `,
        },
        // Pattern 5: role="img" wrapping a complex component
        // <img> is a void element that cannot contain children
        {
          code: `
            <div role="img" aria-label={title} className="pattern-slide">
              <BlockPreview blocks={blocks} minHeight={minHeight} />
            </div>
          `,
        },
        // Pattern 6: role="img" on div with fallback component
        // Container wraps fallback content for avatar/image component
        {
          code: `
            <div
              aria-label={ariaLabel}
              className="avatar-fallback"
              role="img"
            >
              {fallbackComponent}
            </div>
          `,
        },
      ],
      invalid: [
        // True positive: div with role="img" but no children and no backgroundImage
        // Should use <img> tag since it's not a container or styled element
        {
          code: `<div role="img" aria-label="picture" />`,
          errors: 1,
        },
        // True positive: span with role="img" but self-closing (no children)
        {
          code: `<span role="img" aria-label="icon" />`,
          errors: 1,
        },
      ],
    });
  });

  it('should not flag custom combobox widgets', () => {
    const ruleTester = new NoTypeCheckingRuleTester();

    ruleTester.run('prefer-tag-over-role - combobox widgets', rule, {
      valid: [
        {
          code: `
            <div
              role="combobox"
              aria-haspopup="listbox"
              aria-controls="choices"
              aria-expanded={isOpen}
            >
              <input aria-autocomplete="list" />
            </div>
          `,
        },
        {
          code: `
            <input
              role="combobox"
              aria-haspopup="listbox"
              aria-controls="choices"
              aria-expanded={isOpen}
            />
          `,
        },
        {
          // Select-only combobox: no text input, popup state alone identifies the widget
          code: `
            <div
              role="combobox"
              aria-haspopup="listbox"
              aria-controls="choices"
              aria-expanded={isOpen}
            >
              Selected
            </div>
          `,
        },
        {
          // Combobox declaring popup ownership via aria-owns
          code: `<div role="combobox" aria-owns="choices" aria-expanded={isOpen}>Selected</div>`,
        },
      ],
      invalid: [
        {
          code: `<div role="combobox" aria-expanded={isOpen}><input aria-autocomplete="list" /></div>`,
          errors: 1,
        },
      ],
    });
  });

  it('should keep flagging popup buttons and groups', () => {
    const ruleTester = new NoTypeCheckingRuleTester();

    ruleTester.run('prefer-tag-over-role - popup buttons and groups', rule, {
      valid: [],
      invalid: [
        {
          code: `<div role="button" onClick={toggle}>Open</div>`,
          errors: 1,
        },
        {
          code: `<div role="button" tabIndex={0} aria-haspopup="listbox" aria-controls="choices" aria-expanded={isOpen}>Open</div>`,
          errors: 1,
        },
        {
          code: `<div role="group"><button type="button">Save</button><button type="button">Cancel</button></div>`,
          errors: 1,
        },
        {
          code: `<div role="group"><button type="button">Save</button></div>`,
          errors: 1,
        },
      ],
    });
  });

  // Test for JS-1102: Custom table widgets with legitimate ARIA roles
  // These tests verify that ARIA table roles (table, grid, row, rowgroup, cell, gridcell,
  // columnheader, rowheader) are suppressed when container + child roles coexist on div/span.
  // Native table elements (<table>, <tr>, <td>) only work within <table> structures,
  // but virtualized tables use div-based layouts for performance.
  it('should not flag ARIA table roles in complete custom widget patterns', () => {
    const ruleTester = new NoTypeCheckingRuleTester();

    ruleTester.run('prefer-tag-over-role - custom table widgets', rule, {
      valid: [
        // Pattern 1: Complete custom table with container (table) + child roles
        // role="table" on div is valid when it has descendant child roles
        {
          code: `
            <div role="table" className="virtual-table">
              <div role="rowgroup">
                <div role="row">
                  <div role="columnheader">Name</div>
                  <div role="columnheader">Value</div>
                </div>
              </div>
              <div role="rowgroup">
                <div role="row">
                  <div role="cell">Item 1</div>
                  <div role="cell">100</div>
                </div>
              </div>
            </div>
          `,
        },
        // Pattern 2: Custom grid widget with container (grid) + child roles
        // role="grid" on div is valid when it has descendant child roles
        {
          code: `
            <div role="grid" className="rt-table">
              <div role="row" className="rt-tr">
                <div role="gridcell">Cell A1</div>
                <div role="gridcell">Cell B1</div>
              </div>
              <div role="row" className="rt-tr">
                <div role="gridcell">Cell A2</div>
                <div role="gridcell">Cell B2</div>
              </div>
            </div>
          `,
        },
        // Pattern 3: Table with row headers
        // role="rowheader" is valid when inside a custom table structure
        {
          code: `
            <div role="table">
              <div role="row">
                <div role="rowheader">Category</div>
                <div role="cell">Value</div>
              </div>
            </div>
          `,
        },
        // Pattern 4: Deeply nested custom table (React Table style)
        // Virtualized tables use className="rt-*" patterns
        {
          code: `
            <div role="table" className="rt-table">
              <div role="rowgroup" className="rt-tbody">
                <div role="row" className="rt-tr">
                  <div role="cell" className="rt-td">Data</div>
                </div>
              </div>
            </div>
          `,
        },
        // Pattern 5: Span elements with table roles (less common but valid)
        {
          code: `
            <span role="grid">
              <span role="row">
                <span role="gridcell">Cell</span>
              </span>
            </span>
          `,
        },
      ],
      invalid: [
        // True positive: Orphan child role without container ancestor
        // role="row" without ancestor role="table" or role="grid" is invalid
        {
          code: `<div role="row"><div role="cell">Data</div></div>`,
          errors: 2, // Both row and cell are flagged as orphans
        },
        // True positive: Container role without proper child roles
        // role="table" without descendant ARIA table child roles is invalid
        {
          code: `<div role="table"><div>hello</div></div>`,
          errors: 1,
        },
        // True positive: Orphan rowgroup
        {
          code: `<div role="rowgroup"><div>content</div></div>`,
          errors: 1,
        },
        // True positive: Orphan columnheader
        {
          code: `<div role="columnheader">Header</div>`,
          errors: 1,
        },
        // Note: role="grid" is not tested as invalid because the underlying
        // eslint-plugin-jsx-a11y rule does not flag it (no semantic equivalent exists)
      ],
    });
  });

  it('should not flag decorative SVG hidden from everyone', () => {
    const ruleTester = new NoTypeCheckingRuleTester();

    ruleTester.run('prefer-tag-over-role - decorative svg', rule, {
      valid: [
        { code: `<svg role="presentation" aria-hidden="true"><path d="M12 4v16"/></svg>` },
        { code: `<svg role="img" aria-hidden={true}><path d="M12 4v16"/></svg>` },
        // hiding is inherited from an ancestor
        { code: `<span aria-hidden="true"><svg role="img"><path d="M12 4v16"/></svg></span>` },
        { code: `<div hidden><svg role="img"><path d="M12 4v16"/></svg></div>` },
        { code: `<svg role="img" style={{ display: 'none' }}><path d="M12 4v16"/></svg>` },
        // unresolvable aria-hidden is conservatively treated as hidden
        { code: `<svg role="img" aria-hidden={isDecorative}><path d="M12 4v16"/></svg>` },
      ],
      invalid: [
        { code: `<svg role="img" aria-hidden="false"><path d="M5 12h14"/></svg>`, errors: 1 },
        // an unresolvable style is not treated as hiding
        { code: `<svg role="img" style={iconStyle}><path d="M5 12h14"/></svg>`, errors: 1 },
      ],
    });
  });

  // JS-1465: inline SVG with role="img" and proper accessible name
  it('should not flag SVG with role="img" when it has an accessible name', () => {
    const ruleTester = new NoTypeCheckingRuleTester();

    ruleTester.run('prefer-tag-over-role - semantic svg img', rule, {
      valid: [
        // svg role="img" with <title> child — WCAG-recommended inline SVG icon pattern
        {
          code: `<svg role="img" viewBox="0 0 24 24"><title>Arrow Down</title><path d="M12 4v16"/></svg>`,
        },
        // svg role="img" with aria-label
        {
          code: `<svg role="img" aria-label="Settings" viewBox="0 0 24 24"><path d="M10 10"/></svg>`,
        },
        // svg role="img" with aria-labelledby referencing a <title> child
        {
          code: `<svg role="img" aria-labelledby="brand-title"><title id="brand-title">Brand Name</title></svg>`,
        },
        // svg role="img" with dynamic aria-label (i18n pattern) — cannot evaluate statically, suppress
        {
          code: `<svg role="img" aria-label={t('icon.label')} viewBox="0 0 24 24"><path d="M10 10"/></svg>`,
        },
        // svg role="img" with dynamic aria-labelledby — symmetric case, cannot evaluate statically, suppress
        {
          code: `<svg role="img" aria-labelledby={computedId}><path/></svg>`,
        },
      ],
      invalid: [
        // svg role="img" without an accessible name is still a true positive
        {
          code: `<svg role="img" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>`,
          errors: 1,
        },
        // svg role="img" with an explicit empty aria-label provides no accessible name
        {
          code: `<svg role="img" aria-label=""><path d="M5 12h14"/></svg>`,
          errors: 1,
        },
        // svg role="img" with aria-label={null} provides no accessible name
        {
          code: `<svg role="img" aria-label={null}><path d="M5 12h14"/></svg>`,
          errors: 1,
        },
        // svg role="img" with aria-labelledby={null} provides no accessible name
        {
          code: `<svg role="img" aria-labelledby={null}><path d="M5 12h14"/></svg>`,
          errors: 1,
        },
        // svg role="img" with an empty <title> provides no accessible name
        {
          code: `<svg role="img"><title></title><path d="M5 12h14"/></svg>`,
          errors: 1,
        },
        // svg role="img" with a falsy expression in <title> provides no accessible name
        {
          code: `<svg role="img"><title>{false}</title></svg>`,
          errors: 1,
        },
      ],
    });
  });

  // JS-1464: listbox/option composite widgets
  it('should not flag ARIA listbox/option composite widget roles', () => {
    const ruleTester = new NoTypeCheckingRuleTester();

    ruleTester.run('prefer-tag-over-role - composite widget patterns', rule, {
      valid: [
        {
          // Compliant: div-based listbox/option composite widget
          code: `
            <div role="listbox">
              <div role="option">Option 1</div>
              <div role="option">Option 2</div>
            </div>
          `,
        },
        {
          // Compliant: ul/li listbox/option (<option> requires <select> parent)
          code: `
            <ul role="listbox">
              <li role="option">First item</li>
              <li role="option">Second item</li>
            </ul>
          `,
        },
        {
          // Compliant: grouped listbox
          code: `
            <div role="listbox" aria-label="Cities">
              <ul role="group" aria-label="Europe">
                <li role="option" aria-selected="true">Paris</li>
                <li role="option" aria-selected="false">Berlin</li>
              </ul>
            </div>
          `,
        },
        {
          // Compliant: generic grouped listbox
          code: `
            <section role="listbox" aria-label="Projects">
              <div role="group" aria-label="Active projects">
                <div role="option" aria-selected="true">Apollo</div>
                <div role="option" aria-selected="false">Gemini</div>
              </div>
            </section>
          `,
        },
        {
          // Compliant: expression-contained option in a conditional branch
          code: `
            <div role="listbox" aria-label="Cities">
              {isOpen ? <div role="option">Paris</div> : null}
            </div>
          `,
        },
        {
          // Compliant: expression-contained option in a logical OR fallback
          code: `
            <div role="listbox" aria-label="Cities">
              {selectedOption || <div role="option">Paris</div>}
            </div>
          `,
        },
        {
          // Compliant: expression-contained option in a conditional alternate branch
          code: `
            <div role="listbox" aria-label="Cities">
              {isClosed ? null : <div role="option">Paris</div>}
            </div>
          `,
        },
        {
          // Compliant: expression-contained option in a nullish coalescing fallback
          code: `
            <div role="listbox" aria-label="Cities">
              {selectedOption ?? <div role="option">Paris</div>}
            </div>
          `,
        },
        {
          // Compliant: expression-contained option in an array literal
          code: `
            <div role="listbox" aria-label="Cities">
              {[<div role="option">Paris</div>]}
            </div>
          `,
        },
        {
          // Compliant: group is rendered through a TypeScript expression wrapper
          code: `
            <div role="listbox" aria-label="Cities">
              {(<div role="group" aria-label="Europe">
                <div role="option" aria-selected="true">Paris</div>
              </div> as JSX.Element)}
            </div>
          `,
        },
        {
          // Compliant: group is rendered through a non-null expression wrapper
          code: `
            <div role="listbox" aria-label="Cities">
              {(<div role="group" aria-label="Europe">
                <div role="option" aria-selected="true">Paris</div>
              </div>)!}
            </div>
          `,
        },
        {
          // Compliant: group is rendered through a JSX expression child of the listbox
          code: `
            <div role="listbox" aria-label="Cities">
              {isOpen && (
                <div role="group" aria-label="Europe">
                  <div role="option" aria-selected="true">Paris</div>
                </div>
              )}
            </div>
          `,
        },
        {
          // Compliant: group is rendered through a satisfies expression wrapper
          code: `
            <div role="listbox" aria-label="Cities">
              {(<div role="group" aria-label="Europe">
                <div role="option" aria-selected="true">Paris</div>
              </div>) satisfies JSX.Element}
            </div>
          `,
        },
        {
          // Compliant: options come from an iteration callback, the usual grouped listbox shape
          code: `
            <div role="listbox" aria-label="Cities">
              <div role="group" aria-label="Europe">
                {cities.map(city => (
                  <div role="option" aria-selected={city === 'Paris'} key={city}>
                    {city}
                  </div>
                ))}
              </div>
            </div>
          `,
        },
        {
          // Compliant: iteration callback with a block body returning the option
          code: `
            <div role="listbox" aria-label="Cities">
              <div role="group" aria-label="Europe">
                {cities.map(city => {
                  return <div role="option" key={city}>{city}</div>;
                })}
              </div>
            </div>
          `,
        },
        {
          // Compliant: ungrouped listbox whose options come from an iteration callback
          code: `
            <div role="listbox" aria-label="Cities">
              {cities.map(city => <div role="option" key={city}>{city}</div>)}
            </div>
          `,
        },
        {
          // Compliant: Array.from renders the options returned by its map callback.
          code: `
            <div role="listbox" aria-label="Cities">
              <div role="group" aria-label="Europe">
                {Array.from(cities, city => <div role="option" key={city}>{city}</div>)}
              </div>
            </div>
          `,
        },
        {
          // Compliant: options come from a flattened iteration callback
          code: `
            <div role="listbox" aria-label="Cities">
              <div role="group" aria-label="Europe">
                {cityGroups.flatMap(group =>
                  group.cities.map(city => (
                    <div role="option" aria-selected={city === 'Paris'} key={city}>
                      {city}
                    </div>
                  ))
                )}
              </div>
            </div>
          `,
        },
      ],
      invalid: [
        // True positive: option without listbox ancestor (use <option>)
        {
          code: `<div role="option">Orphan option</div>`,
          errors: 1,
        },
        // True positive: listbox without option descendants (use <select>)
        {
          code: `<div role="listbox"><div>hello</div></div>`,
          errors: 1,
        },
        // True positive: group without listbox ancestor
        {
          code: `<div role="group"><div role="option">Item</div></div>`,
          errors: 2,
        },
        // True positive: group inside listbox without option descendants
        {
          code: `<div role="listbox"><div role="group">Europe</div></div>`,
          errors: 2,
        },
        // True positive: a bare function child renders nothing, so the group owns no options
        // and neither it nor the listbox forms a widget. The option keeps its listbox context.
        {
          code: `
            <div role="listbox" aria-label="Cities">
              <div role="group" aria-label="Europe">
                {() => <div role="option">Paris</div>}
              </div>
            </div>
          `,
          errors: 2,
        },
        // True positive: option in an unused initializer is not rendered, so the listbox has
        // no option descendant to own.
        {
          code: `
            <div role="listbox">
              {(() => {
                const unused = <div role="option">Paris</div>;
                return null;
              })()}
            </div>
          `,
          errors: 1,
        },
        // True positive: forEach ignores callback return values, so no option is rendered.
        {
          code: `
            <div role="listbox" aria-label="Cities">
              <div role="group" aria-label="Europe">
                {cities.forEach(city => <div role="option" key={city}>{city}</div>)}
              </div>
            </div>
          `,
          errors: 2,
        },
        // True positive: Array.from's thisArg does not render an option.
        {
          code: `
            <div role="listbox" aria-label="Cities">
              <div role="group" aria-label="Europe">
                {Array.from(cities, city => city, () => <div role="option">Paris</div>)}
              </div>
            </div>
          `,
          errors: 2,
        },
        // A spread can occupy both the input and map callback positions.
        {
          code: `
            <div role="listbox" aria-label="Cities">
              <div role="group" aria-label="Europe">
                {Array.from(...[cities, city => city], () => <div role="option">Paris</div>)}
              </div>
            </div>
          `,
          errors: 2,
        },
        // True positive: nested listbox option is not owned by outer group
        {
          code: `
            <div role="listbox">
              <div role="group">
                <div role="listbox">
                  <div role="option">Nested</div>
                </div>
              </div>
            </div>
          `,
          errors: 1,
        },
        // True positive: a render prop hides the options from the group and the listbox, so
        // neither can claim to own them. The option itself keeps its listbox context, since
        // <option> would be no more valid there than it is now.
        {
          code: `
            <div role="listbox" aria-label="Cities">
              <div role="group" aria-label="Europe">
                <Widget renderOption={() => <div role="option">Paris</div>} />
              </div>
            </div>
          `,
          errors: 2,
        },
        // True positive: the listbox cannot see the group returned from a render prop, but the
        // group owns its own options and both it and the option stay inside the listbox.
        {
          code: `
            <div role="listbox" aria-label="Cities">
              <Widget
                renderGroup={() => (
                  <div role="group" aria-label="Europe">
                    <div role="option" aria-selected="true">Paris</div>
                  </div>
                )}
              />
            </div>
          `,
          errors: 1,
        },
      ],
    });
  });
});
