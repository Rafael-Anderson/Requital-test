// Shape only for the inputs on the auth screens (AuthCard): rounded, no
// border. Their COLOURS (fill, text, placeholder, caret, label, and the
// autofill state) come from `.auth-surface` in app/globals.css, so they are
// set in one place and an autofilled field keeps them. Do not add colour or
// shadow utilities here: an !important box-shadow would cancel the autofill
// inset, and an !important colour would beat the autofill text colour.
export const AUTH_INPUT_CLASS = "!rounded-lg !border-none";
