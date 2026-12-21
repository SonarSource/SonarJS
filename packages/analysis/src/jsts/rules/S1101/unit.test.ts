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
import { rule } from './rule.js';
import { NoTypeCheckingRuleTester } from '../../../../tests/jsts/tools/testers/rule-tester.js';
import { describe } from 'node:test';

describe('S1101', () => {
  const ruleTester = new NoTypeCheckingRuleTester();

  ruleTester.run('hidden-link resolution', rule, {
    valid: [
      {
        // aria-hidden as a boolean JSX expression, not just a string, excludes the anchor.
        code: `
          <div>
            <a href="/a" aria-hidden={true}>Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
      },
      {
        // A resolvable object-form style with a differently-cased "none" value still hides.
        code: `
          <div>
            <a href="/a" style={{ display: 'NONE' }}>Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
      },
    ],
    invalid: [
      {
        // aria-hidden={false} does not hide the anchor: it is compared, and conflicts.
        code: `
          <div>
            <a href="/a" aria-hidden={false}>Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
        errors: 1,
      },
      {
        // hidden={false} does not hide the anchor.
        code: `
          <div>
            <a href="/a" hidden={false}>Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
        errors: 1,
      },
      {
        // An unresolvable dynamic `hidden` value is NOT treated as hidden.
        code: `
          <div>
            <a href="/a" hidden={dynamicHidden}>Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
        errors: 1,
      },
      {
        // A call the resolver can't evaluate is unresolvable, even when it is falsy at runtime.
        code: `
          <div>
            <a href="/a" hidden={Boolean(0)}>Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
        errors: 1,
      },
      {
        // An unresolvable dynamic style value is NOT treated as hidden: dynamic styles rarely hide.
        code: `
          <div>
            <a href="/a" style={dynamicStyle}>Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
        errors: 1,
      },
    ],
  });

  ruleTester.run('parent-scoped comparison', rule, {
    valid: [
      {
        // Different parents: never compared, regardless of identical text.
        code: `
          <div>
            <div><a href="/a">Same</a></div>
            <div><a href="/b">Same</a></div>
          </div>;
        `,
      },
      {
        // A non-rendering function is a real scope boundary, separate from the file-level scope.
        code: `
          const helper = () => <a href="/a">Same</a>;
          const b = <a href="/b">Same</a>;
        `,
      },
      {
        // A switch statement's cases are mutually exclusive conditional branches.
        code: `
          function StatusLink({ status }) {
            switch (status) {
              case 'a':
                return <a href="/status/a">Status</a>;
              default:
                return <a href="/status/b">Status</a>;
            }
          }
        `,
      },
      {
        // The array is the condition, so the child renders the right operand of &&.
        code: `
          <div>
            <a href="/outside">Same</a>
            {Array.from(items, () => <a href="/inside">Same</a>) && 'Ready'}
          </div>;
        `,
      },
      {
        // Spreading into a function call passes the links to that function.
        code: `
          <div>
            <a href="/outside">Same</a>
            {count(...Array.from(items, () => <a href="/inside">Same</a>))}
          </div>;
        `,
      },
    ],
    invalid: [
      {
        // A .map()/.flatMap() callback does not introduce a scope boundary.
        code: `
          <div>
            {items.map(() => <a href="/inside-map">Same</a>)}
            <a href="/outside-map">Same</a>
          </div>;
        `,
        errors: 1,
      },
      {
        // Spreading into an array renders the mapped links in the fragment.
        code: `
          <>
            <a href="/outside">Same</a>
            {[...Array.from(items, () => <a href="/inside">Same</a>)]}
          </>;
        `,
        errors: [{ messageId: 'identicalTextDifferentTarget', line: 4 }],
      },
      {
        // The outer mapper returns the inner array to flatMap.
        code: `
          <div>
            <a href="/outside">Same</a>
            {groups.flatMap(group => {
              return Array.from(group, () => <a href="/inside">Same</a>);
            })}
          </div>;
        `,
        errors: [{ messageId: 'identicalTextDifferentTarget', line: 5 }],
      },
      {
        code: `
          <div>
            <a href="/outside">Same</a>
            {groups.flatMap(group => Array.from(group, () => <a href="/inside">Same</a>))}
          </div>;
        `,
        errors: [{ messageId: 'identicalTextDifferentTarget', line: 4 }],
      },
    ],
  });

  ruleTester.run('conditional siblings compared beyond the immediate predecessor', rule, {
    valid: [],
    invalid: [
      {
        // The "/b" branch must be compared against the unrelated `isAdmin` guard further down, not just its exclusive "/a" sibling.
        code: `
          <div>
            {cond ? <a href="/a">Same</a> : <a href="/b">Same</a>}
            {isAdmin && <a href="/a">Same</a>}
          </div>;
        `,
        errors: [{ messageId: 'identicalTextDifferentTarget', line: 4 }],
      },
    ],
  });

  ruleTester.run('unresolvable aria-label excludes the anchor', rule, {
    valid: [
      {
        // An unresolvable aria-label excludes the anchor even though the visible text matches.
        code: `
          <div>
            <a href="/a" aria-label={dynamicLabel}>Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
      },
      {
        // Idiomatic per-item aria-label: the recommended fix for this rule must not itself be flagged.
        code: `
          <div>
            <a href="/posts/1" aria-label={\`Read more about \${a.title}\`}>Read more</a>
            <a href="/posts/2" aria-label={\`Read more about \${b.title}\`}>Read more</a>
          </div>;
        `,
      },
    ],
    invalid: [],
  });

  ruleTester.run('an empty aria-label falls through to text content', rule, {
    valid: [],
    invalid: [
      {
        // A resolvable but empty aria-label falls through to text content, same as an empty
        // aria-labelledby falling through to aria-label.
        code: `
          <div>
            <a href="/a" aria-label="">Same</a>
            <a href="/b" aria-label="">Same</a>
          </div>;
        `,
        errors: 1,
      },
    ],
  });

  ruleTester.run('aria-labelledby takes precedence over aria-label and text', rule, {
    valid: [
      {
        // Same aria-labelledby id, but different aria-label and text: still the same accessible
        // name, because aria-labelledby outranks both.
        code: `
          <div>
            <a href="/a" aria-labelledby="x" aria-label="A">One</a>
            <a href="/a" aria-labelledby="x" aria-label="B">Two</a>
          </div>;
        `,
      },
    ],
    invalid: [
      {
        code: `
          <div>
            <a href="/a" aria-labelledby="x" aria-label="A">One</a>
            <a href="/b" aria-labelledby="x" aria-label="B">Two</a>
          </div>;
        `,
        errors: 1,
      },
      {
        // A resolvable but empty aria-labelledby falls through to aria-label, same as aria-label
        // falling through to text when it resolves to an empty string.
        code: `
          <div>
            <a href="/a" aria-labelledby="" aria-label="Same">One</a>
            <a href="/b" aria-label="Same">Two</a>
          </div>;
        `,
        errors: 1,
      },
    ],
  });

  ruleTester.run('unresolvable aria-labelledby excludes the anchor', rule, {
    valid: [
      {
        code: `
          <div>
            <a href="/a" aria-labelledby={dynamicId}>Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
      },
      {
        // A spread that could set aria-labelledby is also treated as conservatively unresolvable.
        code: `
          <div>
            <a {...linkProps} href="/a">Same</a>
            <a href="/b" aria-labelledby="x">Same</a>
          </div>;
        `,
      },
    ],
    invalid: [],
  });

  ruleTester.run('a hidden ancestor excludes the anchor', rule, {
    valid: [
      {
        // An ancestor's aria-hidden hides the anchor, even though the anchor's own attributes and
        // its sibling's are unremarkable.
        code: `
          <section aria-hidden="true">
            <div>
              <a href="/a">Same</a>
              <a href="/b">Same</a>
            </div>
          </section>;
        `,
      },
      {
        // An ancestor's boolean hidden attribute hides the anchor.
        code: `
          <div hidden>
            <a href="/a">Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
      },
      {
        // An ancestor's display:none hides the anchor.
        code: `
          <div style={{ display: 'none' }}>
            <a href="/a">Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
      },
      {
        // An ancestor's spread that could set a visibility prop is treated as possibly hidden.
        code: `
          <div {...{ hidden: true }}>
            <a href="/a">Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
      },
      {
        // An ancestor's unresolvable spread is also treated as possibly hidden, conservatively.
        code: `
          <div {...spreadProps}>
            <a href="/a">Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
      },
      {
        // The walk is not limited to the immediate parent: an aria-hidden ancestor three levels
        // up (past two unremarkable wrappers) still hides the anchor.
        code: `
          <section aria-hidden="true">
            <article>
              <div>
                <a href="/a">Same</a>
                <a href="/b">Same</a>
              </div>
            </article>
          </section>;
        `,
      },
    ],
    invalid: [
      {
        // An unresolvable ancestor aria-hidden is NOT treated as hiding the anchor.
        code: `
          <div aria-hidden={dynamicHidden}>
            <a href="/a">Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
        errors: 1,
      },
      {
        // An ancestor's unresolvable style is NOT treated as hiding the anchor.
        code: `
          <div style={wrapperStyle}>
            <a href="/a">Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
        errors: 1,
      },
    ],
  });

  ruleTester.run("a nested element's own aria-labelledby is treated as unresolvable", rule, {
    valid: [
      {
        // A nested aria-labelledby (e.g. a labelled icon) makes the anchor's name unresolvable,
        // even though the visible text matches - excluded rather than compared via that text.
        code: `
          <div>
            <a href="/a"><span aria-labelledby="l1">Save</span></a>
            <a href="/b"><span aria-labelledby="l2">Save</span></a>
          </div>;
        `,
      },
    ],
    invalid: [
      {
        // A nested aria-labelledby that resolves to no id names nothing, so it falls through to
        // the nested element's text content instead of excluding the anchor, same as an empty
        // aria-labelledby on the anchor itself.
        code: `
          <div>
            <a href="/a"><span aria-labelledby="">Save</span></a>
            <a href="/b"><span aria-labelledby="">Save</span></a>
          </div>;
        `,
        errors: 1,
      },
    ],
  });

  ruleTester.run("a nested element's own aria-label overrides its content", rule, {
    valid: [
      {
        // Distinct own-labels on an otherwise-empty nested icon give each link a different name.
        code: `
          <div>
            <a href="/a"><svg aria-label="Download" /></a>
            <a href="/b"><svg aria-label="Share" /></a>
          </div>;
        `,
      },
    ],
    invalid: [
      {
        code: `
          <div>
            <a href="/a"><svg aria-label="Download" /></a>
            <a href="/b"><svg aria-label="Download" /></a>
          </div>;
        `,
        errors: 1,
      },
    ],
  });

  ruleTester.run('chained conditionals are exclusive across the whole chain', rule, {
    valid: [
      {
        // A chained ternary (`a ? X : (b ? Y : Z)`) makes all three branches pairwise exclusive.
        code: `
          <div>
            {a ? <a href="/1">D</a> : b ? <a href="/2">D</a> : <a href="/3">D</a>}
          </div>;
        `,
      },
      {
        // Each early return excludes every later statement, not just the immediately preceding guard.
        code: `
          function F(a, b) {
            if (a) return <a href="/1">D</a>;
            if (b) return <a href="/2">D</a>;
            return <a href="/3">D</a>;
          }
        `,
      },
    ],
    invalid: [],
  });

  ruleTester.run(
    'an expression-free template literal href is resolved like a string literal',
    rule,
    {
      valid: [
        {
          // Same target, one written as a template literal: recognized as the same href, not flagged.
          code: `
          <div>
            <a href={\`/a\`}>Same</a>
            <a href="/a">Same</a>
          </div>;
        `,
        },
      ],
      invalid: [
        {
          // A template-literal href is resolved rather than treated as unresolvable, so this
          // still gets flagged like the all-string-literal equivalent would.
          code: `
          <div>
            <a href={\`/a\`}>Same</a>
            <a href="/b">Same</a>
          </div>;
        `,
          errors: 1,
        },
      ],
    },
  );

  ruleTester.run(
    'an expression-free template literal aria-label is resolved like a string literal',
    rule,
    {
      valid: [
        {
          // Same target: resolving the template-literal label correctly must not itself flag this.
          code: `
          <div>
            <a href="/a" aria-label={\`Read more\`}>One</a>
            <a href="/a" aria-label="Read more">Two</a>
          </div>;
        `,
        },
      ],
      invalid: [
        {
          // A template-literal aria-label is resolved rather than treated as unresolvable, so this
          // still gets flagged like the all-string-literal equivalent would.
          code: `
          <div>
            <a href="/a" aria-label={\`Same\`}>One</a>
            <a href="/b" aria-label="Same">Two</a>
          </div>;
        `,
          errors: 1,
        },
      ],
    },
  );

  ruleTester.run(
    'an expression-free template literal text child is resolved like a string literal',
    rule,
    {
      valid: [
        {
          // Same target: resolving the template-literal text correctly must not itself flag this.
          code: `
          <div>
            <a href="/a">{\`Read more\`}</a>
            <a href="/a">Read more</a>
          </div>;
        `,
        },
      ],
      invalid: [
        {
          // A template-literal text child is resolved rather than treated as unresolvable, so this
          // still gets flagged like the all-string-literal equivalent would.
          code: `
          <div>
            <a href="/a">{\`Same\`}</a>
            <a href="/b">Same</a>
          </div>;
        `,
          errors: 1,
        },
      ],
    },
  );
});
