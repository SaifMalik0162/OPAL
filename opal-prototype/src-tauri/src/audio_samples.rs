use symphonia::core::audio::{AudioBufferRef, SampleBuffer, SignalSpec};

#[derive(Default)]
pub(super) struct InterleavedSamples {
    spec: Option<SignalSpec>,
    buffer: Option<SampleBuffer<f32>>,
    #[cfg(test)]
    allocations: usize,
}

impl InterleavedSamples {
    pub(super) fn copy(&mut self, decoded: AudioBufferRef<'_>) -> &[f32] {
        let spec = *decoded.spec();
        let capacity = decoded.capacity();
        if self.spec != Some(spec)
            || self
                .buffer
                .as_ref()
                .is_none_or(|buffer| buffer.capacity() < capacity * spec.channels.count())
        {
            self.buffer = Some(SampleBuffer::new(capacity as u64, spec));
            self.spec = Some(spec);
            #[cfg(test)]
            {
                self.allocations += 1;
            }
        }
        let buffer = self.buffer.as_mut().expect("decoded sample buffer");
        // copy_interleaved_ref resets the written length, including short final
        // packets, so samples from the previous packet cannot enter the analysis.
        buffer.copy_interleaved_ref(decoded);
        buffer.samples()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::borrow::Cow;
    use symphonia::core::audio::{AudioBuffer, Channels, Signal};

    #[test]
    fn reusable_samples_match_fresh_buffers_across_packet_sizes_and_formats() {
        let mut scratch = InterleavedSamples::default();
        for (capacity, frames, channels, rate, expected_allocations) in [
            (
                1024,
                1024,
                Channels::FRONT_LEFT | Channels::FRONT_RIGHT,
                44100,
                1,
            ),
            (
                1024,
                37,
                Channels::FRONT_LEFT | Channels::FRONT_RIGHT,
                44100,
                1,
            ),
            (
                512,
                512,
                Channels::FRONT_LEFT | Channels::FRONT_RIGHT,
                44100,
                1,
            ),
            (
                2048,
                2048,
                Channels::FRONT_LEFT | Channels::FRONT_RIGHT,
                44100,
                2,
            ),
            (2048, 73, Channels::FRONT_LEFT, 48000, 3),
            (2048, 0, Channels::FRONT_LEFT, 48000, 3),
        ] {
            let spec = SignalSpec::new(rate, channels);
            let mut decoded = AudioBuffer::<i16>::new(capacity, spec);
            decoded.render_reserved(Some(frames));
            for channel in 0..channels.count() {
                for (index, sample) in decoded.chan_mut(channel).iter_mut().enumerate() {
                    *sample = ((index as i32 * 17 + channel as i32 * 101) % 32768) as i16;
                }
            }
            let mut fresh = SampleBuffer::<f32>::new(capacity, spec);
            fresh.copy_interleaved_ref(AudioBufferRef::S16(Cow::Borrowed(&decoded)));
            assert_eq!(
                scratch.copy(AudioBufferRef::S16(Cow::Borrowed(&decoded))),
                fresh.samples()
            );
            assert_eq!(scratch.allocations, expected_allocations);
        }
    }
}
