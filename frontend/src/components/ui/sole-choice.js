/**
 * The starting value for a list of actions: the only one there is, or nothing. An action picked in
 * advance is one the person may apply without having chosen it.
 */
export const soleChoice = (options) => (options.length === 1 ? options[0] : '');
