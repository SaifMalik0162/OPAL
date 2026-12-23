const KEY = "opal.local-profile.v1";
export function cleanProfile(value) {
  return {
    name: typeof value?.name === "string" ? value.name.trim().slice(0, 48) : "",
    bio: typeof value?.bio === "string" ? value.bio.trim().slice(0, 160) : "",
    photo: typeof value?.photo === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value.photo) && value.photo.length < 150_000 ? value.photo : "",
  };
}
export function readLocalProfile(storage) {
  try { return cleanProfile(JSON.parse((storage ?? window.localStorage).getItem(KEY))); }
  catch { return cleanProfile(null); }
}
export function saveLocalProfile(profile, storage) {
  try { (storage ?? window.localStorage).setItem(KEY, JSON.stringify(cleanProfile(profile))); return true; }
  catch { return false; }
}
