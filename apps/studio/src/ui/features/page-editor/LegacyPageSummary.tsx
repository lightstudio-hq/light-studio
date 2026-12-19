import type { ReactElement } from 'react';
import type { PageDraft } from './page-editor-model.js';
import { blockText } from './block-editor-messages.js';
import { useUiLanguage } from '../../app/messages.js';

export function LegacyPageSummary(props: { readonly draft: PageDraft }): ReactElement {
  useUiLanguage();
  const text = blockText();
  return (
    <section>
      <h1>{props.draft.title}</h1>
      <p role="status">{text.legacy}</p>
      <a href="#/settings">{text.style}</a>
      <label>
        {text.title}
        <input value={props.draft.title} readOnly />
      </label>
      <label>
        {text.intro}
        <textarea value={props.draft.intro} readOnly />
      </label>
      <ol>
        {props.draft.modules.map((module, index) => (
          <li key={index}>{module.display.title ?? module.display.type}</li>
        ))}
      </ol>
    </section>
  );
}
