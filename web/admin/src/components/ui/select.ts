import type { Component } from 'vue'

/** Select — a combobox button with a listbox that floats over the page.
 *
 *  The list opens above or below the button, whichever side has room, and
 *  teleports into the open `<dialog>` it lives in so it is not trapped behind
 *  the dialog's top layer. Arrow keys, Home, End, Enter, Space and a short
 *  typeahead all move through the options; Escape closes the list and gives
 *  the focus back to the button.
 */

/** The class name of each part. Every field is optional. */
export interface SelectClasses {
  root?: string
  trigger?: string
  value?: string
  chevron?: string
  menu?: string
  option?: string
  optionIcon?: string
  optionLabel?: string
  check?: string
}

/** One option. `value` is what v-model holds; `label` is what is shown. */
export interface SelectOption {
  value: string
  label: string
  /** Plain text the typeahead matches against. Defaults to `label`. */
  text?: string
  disabled?: boolean
  /** A component rendered before the label. */
  icon?: Component
}