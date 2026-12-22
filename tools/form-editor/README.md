# Form Editor

A DA sidebar extension for the form block (`blocks/form`). With the cursor in a form block, it
shows the form's outline and edits the form JSON in the block's code block. It stands alone: it
needs no other extension or block operator.

## Setup

Add a row to the `library` sheet of the site's DA config (`https://da.live/config#/{org}/{site}/`):

| title | path |
|---|---|
| Form Editor | `https://main--daform--sakshi-arora1.preview.da.live/tools/form-editor/form-editor.html` |

Reload the editor, open **Form Editor** from the sidebar, and place the cursor in a form block.

## Outline

- One row per item: its component (small, gray) and its label. Panels show their items indented
  under a guide line. The top row is the form and its title; its only action, the wrench, opens the
  form's properties (its title and other settings).
- Hover a row (or select it) for its actions:
  - **+** opens the component list and inserts the chosen component after the item, or at the end
    of a panel (on a panel's row). An empty form shows **Add a component** instead.
  - **Duplicate** inserts a copy after the item, with new names (and ids) for it and its items.
  - **Wrench** opens the item's property sheet (also: double-click, or Enter).
  - **Rules** selects the item and opens the Rule Editor plugin. The site's `library` sheet needs a
    row titled `Rule Editor` for it (the panel id is the title in lower case, with dashes for
    spaces). The plugin does not yet receive which item was chosen, so pick it in its field list.
  - **Dustbin** deletes the item (also: Delete).
- Drag a row to move the item: onto the top or bottom half of a row to place it before or after,
  onto the middle of a panel to move it inside. Alt+↑ / Alt+↓ moves the focused row.

## Property sheet

A breadcrumb above the sheet shows where the item sits (form › panels › item); click the form or a
panel in it to open that one's properties.

Built from the component models in `blocks/form/models/form-components` (`...` references into
`form-common` are resolved): the model's tabs (Basic, Validation, Help Content, …), its fields and
their conditions, plus a **JSON** tab for the item as a whole. Changes are saved as soon as a field
changes. Model fields map to the item's AF JSON:

- `jcr:title` → `label.value`, `hideTitle` → `label.visible: false`
- `*Message` fields → `constraintMessages.*`, `minimumDate` / `maximumDate` → `minimum` / `maximum`
- `checkedValue` / `uncheckedValue` → `enum[0]` / `enum[1]`, `orientation` →
  `properties["afs:layout"].orientation`, `textIsRich` → `richText`
- standard AF properties (`name`, `required`, `placeholder`, `default`, `enum`, `description`, …)
  stay top-level; any other field goes under `properties`. Empty values remove the property.

Dropdown, checkbox-group and radio-group **Options** use paired **Data value** / **Display label**
rows in both this sidebar and the Block Inspector. Use the drag handle on the right to reorder a
pair, the bin icon to remove it, and **Add option** to add one. Focus the drag handle and use
Up/Down arrow keys to reorder with the keyboard; focus follows the moved handle. Changes save
the pair together, keeping `enum`, `enumNames`, value types and default selections. An omitted or cleared
display label falls back to its data value (cleared labels use `null` in `enumNames`). Other
multi-value fields retain their one-value-per-line editor, and standalone checkboxes retain their
checked/unchecked value controls. Unsupported legacy values or unequal option-array lengths show
a warning and remain untouched; use the **JSON** tab to correct them.

An item's component is chosen by its `:type`, then its `fieldType` (`text`, `select`, `tel`,
`text-area`, `date`, `file`, … are accepted too); buttons by `buttonType`. Unknown types use the
Text Input model.

## How it works

- `form-editor.js` follows the live document with the DA plugin SDK
  (`actions.subscribeLiveDocument`). The selected block (`selection.blockIndex`) is used when it is
  a form block (`form-model.js` `readFormBlock`).
- Each change rewrites the form JSON (keeping its indentation) and replaces the block with
  `actions.sendHTML(html, { replace: true, expected })`. DA refuses the change if the cursor left
  the block or the document changed meanwhile; the sidebar then shows the error.
- `components.js` loads the component models from the site (the form's own sheet is `_form.json`)
  (`/blocks/form/models/form-components/`).
- `block-operator-sync.js` shares selection with the Layout view and Block Inspector.
  It contains only the iframe connection and required message/id helpers; outline registration
  and relaying remain in `scripts/block-operator-sync.js`. The Form Editor does not import that
  scripts entry point.
- Panels in the Layout view (`blocks/form/formeditor.js`): selecting a panel or an item (here or
  on the canvas) marks the panels around it `data-active`, the rule engine's activeChild signal,
  so a layout that shows one panel at a time (a wizard step) shows it. No field is invalid in
  Layout, so navigation that waits for valid input (a wizard's Next) never blocks the author.
  Preview and the published page are unchanged.
- Tests: `npm test` (`test/form-editor.test.mjs`).
