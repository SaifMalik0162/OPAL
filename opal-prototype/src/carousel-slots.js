// Empty slots belong to the same five-position loop as real projects.
export function carouselSlots(projects, cursor = 0) {
  const count = projects.length;
  if (!count) return [-2, -1, 0, 1, 2].map((offset) => ({ project: null, offset, slot: offset, key: offset, create: offset === 0 }));
  const size = Math.max(5, count);
  const slots = Array.from({ length: 7 }, (_, i) => {
    const offset = i - 3;
    const slot = cursor + offset;
    const index = ((slot % size) + size) % size;
    return { project: projects[index] ?? null, offset, slot, key: slot };
  });
  const createSlot = [0, 1, -1, 2, -2].map((offset) => slots.find((slot) => slot.offset === offset)).find((slot) => !slot.project);
  if (createSlot) createSlot.create = true;
  return slots;
}
