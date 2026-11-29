'use strict';
(() => {
  const filters = Object.freeze({
    natural:'none',
    bright:'brightness(1.17) contrast(1.06)',
    warm:'sepia(.28) saturate(1.18) brightness(1.05)',
    cool:'hue-rotate(16deg) saturate(1.12) contrast(1.07)',
    mono:'grayscale(1) contrast(1.12)',
  });
  function supported() {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    return Boolean(context && 'filter' in context && typeof canvas.captureStream === 'function');
  }

  function processor(key) {
    const filter = filters[key];
    let source, frameTimer;
    const output = {
      name: 'AlSat360 camera color',
      async init({ track }) {
        if (!supported()) throw Error('Bu tarayıcı kamera efektini yayına aktaramıyor.');
        source = document.createElement('video');
        source.muted = true;
        source.playsInline = true;
        source.srcObject = new MediaStream([track]);
        try {
          await source.play();
          const canvas = document.createElement('canvas');
          const width = source.videoWidth || 640;
          const height = source.videoHeight || 480;
          const scale = Math.min(1, 640 / Math.max(width, height));
          canvas.width = Math.max(2, Math.round(width * scale / 2) * 2);
          canvas.height = Math.max(2, Math.round(height * scale / 2) * 2);
          const context = canvas.getContext('2d', { alpha:false });
          context.filter = filter;
          const draw = () => {
            if (source?.readyState >= 2) context.drawImage(source, 0, 0, canvas.width, canvas.height);
          };
          draw();
          output.processedTrack = canvas.captureStream(24).getVideoTracks()[0];
          frameTimer = setInterval(draw, 1000 / 24);
        } catch (error) {
          await output.destroy();
          throw error;
        }
      },
      async restart(options) {
        await output.destroy();
        await output.init(options);
      },
      async destroy() {
        clearInterval(frameTimer);
        output.processedTrack?.stop();
        output.processedTrack = undefined;
        if (source) {
          source.pause();
          source.srcObject = null;
          source = null;
        }
      },
    };
    return output;
  }

  async function publish(local, facingMode, key) {
    if (!Object.hasOwn(filters,key) || key === 'natural') {
      await local.setCameraEnabled(true,{ facingMode });
      return;
    }
    const track = await LivekitClient.createLocalVideoTrack({ facingMode });
    try {
      await track.setProcessor(processor(key));
      await local.publishTrack(track,{ source:LivekitClient.Track.Source.Camera });
    } catch (error) {
      track.stop();
      throw error;
    }
  }

  window.liveCameraEffects = { filters, supported, publish };
})();
