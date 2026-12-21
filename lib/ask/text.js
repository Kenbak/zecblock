/* Side-effect-free text helpers shared by the browser and the v1 handler. */

// Remove a trailing run of any of `chars` in linear time. Anchored regexes such
// as /[?.!]+$/ retry from every position of a long run and turn quadratic on
// questions like "!!!!…x", so user-controlled text never goes through them.
function trimEndChars(text, chars) {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1])) end--;
  return end === text.length ? text : text.slice(0, end);
}

const stripQuestionPunctuation = text => trimEndChars(text, '?.!');
const stripTrailingZeros = text => trimEndChars(text, '0');

module.exports = { trimEndChars, stripQuestionPunctuation, stripTrailingZeros };
