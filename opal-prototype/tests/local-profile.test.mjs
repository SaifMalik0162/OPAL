import test from 'node:test';
import assert from 'node:assert/strict';
import { readLocalProfile, saveLocalProfile } from '../src/local-profile.js';

test('local profile survives reopening with its name, bio and compact photo', () => {
  const items = new Map();
  const storage = { getItem: key => items.get(key), setItem: (key, value) => items.set(key, value) };
  assert.equal(saveLocalProfile({ name: '  Studio  ', bio: '  My sound.  ', photo: 'data:image/jpeg;base64,YQ==' }, storage), true);
  assert.deepEqual(readLocalProfile(storage), { name: 'Studio', bio: 'My sound.', photo: 'data:image/jpeg;base64,YQ==' });
});

test('missing, corrupt and unavailable profile storage yield an empty usable profile', () => {
  for (const storage of [{ getItem: () => null }, { getItem: () => '{' }, { getItem: () => { throw Error('blocked'); } }]) {
    assert.deepEqual(readLocalProfile(storage), { name: '', bio: '', photo: '' });
  }
});

test('untrusted photo URLs and invalid field types cannot become saved profile content', () => {
  const storage = { getItem: () => JSON.stringify({ name: {}, bio: [], photo: 'https://remote.test/photo.jpg' }) };
  assert.deepEqual(readLocalProfile(storage), { name: '', bio: '', photo: '' });
});

test('failed saves report failure without overwriting the previous profile', () => {
  const previous = JSON.stringify({ name: 'Keep me', bio: '', photo: '' });
  const storage = { getItem: () => previous, setItem: () => { throw Error('full'); } };
  assert.equal(saveLocalProfile({ name: 'New name' }, storage), false);
  assert.equal(readLocalProfile(storage).name, 'Keep me');
});
