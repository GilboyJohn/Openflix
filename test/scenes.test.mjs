import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeSceneTitle } from '../lib/scenes.mjs';

test('scene titles decode standard XML punctuation exactly once',()=>{
  assert.equal(decodeSceneTitle('River &amp; Rain &quot;Dawn&quot; &lt;I&gt;'), 'River & Rain "Dawn" <I>');
  assert.equal(decodeSceneTitle('The Pilot&apos;s Map'),"The Pilot's Map");
  assert.equal(decodeSceneTitle('A &amp;quot; B &amp;apos; C &amp;amp;'), 'A &quot; B &apos; C &amp;');
  assert.equal(decodeSceneTitle('North &unknown; South'), 'North &unknown; South');
  assert.equal(decodeSceneTitle(undefined),undefined);
});
