import { config } from './config.mjs';
import { buildClock } from './clock.mjs';
import type { Visualiser, VisualiserDataFactory } from './types.mjs';

export function buildVisualiser(dataFactory: VisualiserDataFactory): Visualiser {
    const BACKGROUND_COLOUR = 'black',
        // Speeds in the config are per 'tick'. Animations advance by elapsed time, so they
        // run at the same speed whatever the refresh rate of the screen.
        TICK_MILLIS = 1000 / 60,
        // A longer gap than this is a pause (e.g. a hidden tab), not a slow frame.
        MAX_FRAME_MILLIS = 250;

    let isStarted = false,
        elCanvas: HTMLCanvasElement,
        ctx: CanvasRenderingContext2D,
        width: number,
        height: number,
        ratio: number,
        snapshotMask: HTMLCanvasElement | null = null,
        foregroundGradient: CanvasGradient | null = null,
        frameId: number | null = null,
        lastFrameTs: number | null = null,
        fadeOutTimeout: ReturnType<typeof setTimeout> | null = null,
        visualiserId = 'None';

    function updateCanvasSize() {
        const newWidth = elCanvas.offsetWidth,
            newHeight = elCanvas.offsetHeight,
            newRatio = window.devicePixelRatio || 1;
        if (!newWidth || !newHeight) {
            return; // the canvas is hidden while sleeping, this will be called again when it reappears
        }
        if (newWidth === width && newHeight === height && newRatio === ratio) {
            return;
        }

        // Setting the size erases the canvas. Keep a stretched copy of the picture on show until the
        // next frame is drawn (by us or by the snow machine) to avoid flickering during a resize.
        const previous = document.createElement('canvas');
        previous.width = elCanvas.width;
        previous.height = elCanvas.height;
        previous.getContext('2d')!.drawImage(elCanvas, 0, 0);

        width = newWidth;
        height = newHeight;
        ratio = newRatio;
        snapshotMask = null;
        foregroundGradient = null;
        elCanvas.width = width * ratio;
        elCanvas.height = height * ratio;
        ctx.drawImage(previous, 0, 0, elCanvas.width, elCanvas.height);
        ctx.scale(ratio, ratio);
        updateAnimation();
    }

    function clearCanvas() {
        ctx.fillStyle = BACKGROUND_COLOUR;
        ctx.fillRect(0, 0, width, height);
    }

    function makeRgb(v: number): string {
        return `rgb(${v},${v},${v})`;
    }

    const clock = buildClock();

    const phonograph = (() => {
        const phonographConfig = config.visualiser.phonograph,
            minRadius = phonographConfig.minRadius,
            gapTotal = phonographConfig.gapTotal,
            snapshotStartColour = phonographConfig.snapshotStartColour,
            snapshotStopColour = phonographConfig.snapshotStopColour,
            audioData = dataFactory.audioDataSource()
                .withBucketCount(phonographConfig.bucketCount)
                .withRedistribution(phonographConfig.bucketSpread)
                .withFiltering(phonographConfig.silenceThresholdMillis)
                .withShuffling()
                .build();

        type Wedge = { radius: number; start: number; end: number; tipX: number; tipY: number };
        const startTs = clock.nowMillis(),
            snapshots: { distance: number; wedges: Wedge[] }[] = [];
        let lastSnapshotTs = startTs;

        // Trace the two sides of a one-pixel border as filled sectors. Offsetting the
        // straight edges moves their intersection along the bisector of the wedge.
        function fillWedges(wedges: Wedge[], distance: number, inset: number, colour: string) {
            const cx = width / 2, cy = height / 2;
            ctx.fillStyle = colour;
            ctx.beginPath();
            for (const wedge of wedges) {
                const radius = wedge.radius + distance - inset;
                if (radius <= Math.abs(inset)) {
                    continue;
                }
                const angle = Math.asin(inset / radius);
                if (wedge.start + angle >= wedge.end - angle) {
                    continue;
                }
                const x = cx + inset * wedge.tipX, y = cy + inset * wedge.tipY;
                ctx.moveTo(x, y);
                ctx.arc(cx, cy, radius, wedge.start + angle, wedge.end - angle);
                ctx.closePath();
            }
            ctx.fill();
        }

        // All snapshots share the same radial falloff. Apply it once to the flat
        // greyscale wedges, before drawing the bright foreground.
        function fadeSnapshots(distance: number) {
            if (!snapshotMask) {
                snapshotMask = document.createElement('canvas');
                snapshotMask.width = elCanvas.width;
                snapshotMask.height = elCanvas.height;
                const mask = snapshotMask.getContext('2d')!,
                    cx = width / 2, cy = height / 2;
                mask.scale(ratio, ratio);
                const fade = mask.createRadialGradient(cx, cy, minRadius / 2, cx, cy, distance);
                fade.addColorStop(0, 'black');
                fade.addColorStop(1, 'transparent');
                mask.fillStyle = fade;
                mask.fillRect(0, 0, width, height);
            }
            ctx.save();
            ctx.resetTransform();
            ctx.drawImage(snapshotMask, 0, 0);
            ctx.restore();
        }

        return (ticks: number) => {
            const cx = width / 2,
                cy = height / 2,
                maxRadius = Math.min(cx, cy),
                now = clock.nowMillis(),
                snapshotFadeOutDistance = maxRadius * phonographConfig.snapshotFadeOutFactor;

            clearCanvas();

            for (const snapshot of snapshots) {
                const v = Math.max(0, snapshotStopColour + snapshotStartColour * (1 - snapshot.distance / snapshotFadeOutDistance));
                fillWedges(snapshot.wedges, snapshot.distance, -0.5, 'black');
                fillWedges(snapshot.wedges, snapshot.distance, 0.5, makeRgb(v));
                snapshot.distance += phonographConfig.snapshotSpeed * ticks;
            }
            if (snapshots.length) {
                fadeSnapshots(snapshotFadeOutDistance);
                while (snapshots.length && snapshots[0].distance >= snapshotFadeOutDistance) {
                    snapshots.shift();
                }
            }

            const dataBuckets = audioData.get(),
                record = now - lastSnapshotTs > phonographConfig.snapshotIntervalMillis;
            if (record) {
                lastSnapshotTs = now;
            }
            if (!dataBuckets.length) {
                return;
            }
            if (!foregroundGradient) {
                foregroundGradient = ctx.createRadialGradient(cx, cy, minRadius / 2, cx, cy, maxRadius);
                foregroundGradient.addColorStop(0, makeRgb(phonographConfig.gradientStartColour));
                foregroundGradient.addColorStop(1, makeRgb(phonographConfig.gradientStopColour));
            }

            const anglePerBucket = Math.PI * 2 / dataBuckets.length,
                offset = Math.PI * 2 * (now - startTs) * phonographConfig.offsetRate,
                wedges: Wedge[] | null = record ? [] : null;
            ctx.fillStyle = foregroundGradient;
            dataBuckets.forEach((value, i) => {
                const start = offset + anglePerBucket * i + gapTotal / dataBuckets.length,
                    end = offset + anglePerBucket * (i + 1),
                    radius = minRadius + value * (maxRadius - minRadius);

                ctx.beginPath();
                ctx.moveTo(cx, cy);
                ctx.arc(cx, cy, radius, start, end);
                ctx.closePath();
                ctx.fill();

                if (wedges) {
                    const mid = (start + end) / 2, scale = 1 / Math.sin((end - start) / 2);
                    wedges.push({ radius, start, end, tipX: Math.cos(mid) * scale, tipY: Math.sin(mid) * scale });
                }
            });

            if (wedges) {
                snapshots.push({ distance: 0, wedges });
            }
        };
    })();

    const oscillograph = (() => {
        const { bucketCount, waveSpeed, minWaveLightness } = config.visualiser.oscillograph,
            audioData = dataFactory.audioDataSource()
                .withBucketCount(bucketCount)
                .withFiltering(5000)
                .build();
        let step = 0;

        return (ticks: number) => {
            const startX = width > 500 ? 50 : 25,
                endX = width - startX,
                cy = height / 2;

            clearCanvas();
            if (endX <= startX) {
                return;
            }
            audioData.get().forEach((v, i) => {
                const frequency = i + 1,
                    radians = 2 * Math.PI * frequency / (endX - startX),
                    phase = step * frequency * radians,
                    amplitude = v * cy,
                    spacing = Math.floor((endX - startX) / (16 * frequency));

                ctx.strokeStyle = `hsl(0,0%,${Math.floor(minWaveLightness + (100 - minWaveLightness) * (1 - v))}%)`;
                ctx.beginPath();
                let x = startX, y = cy + amplitude * Math.sin(phase);
                ctx.moveTo(x, y);
                if (spacing < 4) {
                    // Keep the original samples for waves too short to benefit from curves.
                    for (x = startX + 1; x < endX; x++) {
                        ctx.lineTo(x, cy - amplitude * Math.sin((x - startX) * radians - phase));
                    }
                } else {
                    // Match both the sine and its slope at each end of a cubic segment.
                    // At 16 segments per cycle the interpolation error is below 0.007% of amplitude.
                    let slope = -amplitude * radians * Math.cos(phase);
                    while (x < endX - 1) {
                        const nextX = Math.min(x + spacing, endX - 1),
                            angle = (nextX - startX) * radians - phase,
                            nextY = cy - amplitude * Math.sin(angle),
                            nextSlope = -amplitude * radians * Math.cos(angle),
                            dx = (nextX - x) / 3;
                        ctx.bezierCurveTo(x + dx, y + slope * dx, nextX - dx, nextY - nextSlope * dx, nextX, nextY);
                        x = nextX;
                        y = nextY;
                        slope = nextSlope;
                    }
                }
                ctx.stroke();
            });
            step += waveSpeed * ticks;
        };
    })();

    const spirograph = (() => {
        const spirographConfig = config.visualiser.spirograph,
            audioData = dataFactory.audioDataSource()
                .withBucketCount(spirographConfig.bucketCount)
                .withRedistribution(spirographConfig.bucketSpread)
                .withShuffling()
                .withFiltering(spirographConfig.silenceThresholdMillis)
                .build(),
            history: number[][] = [],
            rotBase = spirographConfig.rotationBaseValue,
            alphaCycleRate = spirographConfig.alphaCycleRate,
            aspectRatio = spirographConfig.aspectRatio,
            rotationFactor = spirographConfig.rotationFactor,
            maxRadiusSize = spirographConfig.maxRadiusSize,
            minRadiusSize = spirographConfig.minRadiusSize,
            historySize = spirographConfig.historySize,
            backgroundLoop = spirographConfig.backgroundLoop,
            foregroundLoop = spirographConfig.foregroundLoop,
            backgroundAlphaCalc = buildAlphaCalc(backgroundLoop),
            foregroundAlphaCalc = buildAlphaCalc(foregroundLoop);

        let t = 0,
            ticksSinceHistoryAdded = 0;

        function buildAlphaCalc(loopConfig: { minAlpha: number; maxAlpha: number; offset: number }) {
            const { minAlpha, maxAlpha, offset } = loopConfig;
            return (age: number, value: number): number => {
                const f = (offset + t / alphaCycleRate + value * age) % 1;
                return minAlpha + (maxAlpha - minAlpha) * f;
            };
        }

        function drawHistory(cx: number, cy: number, minRadius: number, maxRadius: number, alphaCalc: (age: number, value: number) => number, angleDiff: number, initialDirection: number) {
            let age = 0;
            history.forEach(p => {
                age += 1 / history.length;
                let direction = initialDirection;
                p.forEach((value, i) => {
                    const xRadius = minRadius + (maxRadius - minRadius) * value;
                    ctx.globalAlpha = alphaCalc(age, value);
                    ctx.beginPath();
                    ctx.ellipse(cx, cy, xRadius, xRadius * aspectRatio, (angleDiff * i + t * rotBase * (i + 1) + age * value * rotationFactor) * direction, 0, Math.PI * 2);
                    ctx.stroke();
                    direction *= -1;
                });
            });
        }

        return (ticks: number) => {
            const dataBuckets = audioData.get();

            clearCanvas();
            // Add to the history once per tick, so that the trail lasts equally long on faster screens. In
            // between, just refresh the newest entry. The threshold is below 1 to allow for uneven frame times.
            ticksSinceHistoryAdded += ticks;
            if (!history.length || ticksSinceHistoryAdded > 0.9) {
                ticksSinceHistoryAdded = (ticksSinceHistoryAdded - 1) % 1;
                history.push(dataBuckets);
                if (history.length > historySize) {
                    history.shift();
                }
            } else {
                history[history.length - 1] = dataBuckets;
            }
            t += ticks;
            if (!dataBuckets.length) {
                return;
            }

            const bucketCount = dataBuckets.length,
                angleDiff = Math.PI * 2 / bucketCount,
                cx = width / 2,
                cy = height / 2,
                smallestDimension = Math.min(height, width),
                bgMaxRadius = maxRadiusSize * smallestDimension * backgroundLoop.maxRadiusFactor,
                bgMinRadius = minRadiusSize * smallestDimension * backgroundLoop.minRadiusFactor,
                fgMaxRadius = maxRadiusSize * smallestDimension,
                fgMinRadius = minRadiusSize * smallestDimension;

            // Every ellipse has 180-degree rotational symmetry about the canvas centre.
            // Only copy pixels when rotation maps the backing bitmap exactly onto itself.
            const w = elCanvas.width, h = elCanvas.height,
                mirror = w === width * ratio && h === height * ratio && h > 1;
            ctx.save();
            if (mirror) {
                ctx.beginPath();
                ctx.rect(0, 0, width, Math.ceil(h / 2) / ratio);
                ctx.clip();
            }
            ctx.strokeStyle = 'white';
            drawHistory(cx, cy, bgMinRadius, bgMaxRadius, backgroundAlphaCalc, angleDiff, -1);
            drawHistory(cx, cy, fgMinRadius, fgMaxRadius, foregroundAlphaCalc, angleDiff, 1);
            ctx.restore();
            if (mirror) {
                const rows = Math.floor(h / 2);
                ctx.save();
                ctx.setTransform(-1, 0, 0, -1, w, h);
                ctx.drawImage(elCanvas, 0, 0, w, rows, 0, 0, w, rows);
                ctx.restore();
            }
        };
    })();

    const visualiserLookup: Record<string, (ticks: number) => void> = {
        "None": () => {},
        "Spirograph": spirograph,
        "Oscillograph": oscillograph,
        "Phonograph": phonograph
    };

    function updateAnimation() {
        if (isStarted && visualiserId !== 'None' && width && height) {
            frameId ??= requestAnimationFrame(paint);
        } else if (frameId !== null) {
            cancelAnimationFrame(frameId);
            frameId = null;
            lastFrameTs = null;
        }
    }

    function paint(ts: number) {
        const elapsedMillis = lastFrameTs === null ? TICK_MILLIS : ts - lastFrameTs,
            ticks = elapsedMillis > MAX_FRAME_MILLIS ? 1 : elapsedMillis / TICK_MILLIS;
        frameId = null;
        lastFrameTs = ts;
        if (window.devicePixelRatio !== ratio) {
            updateCanvasSize(); // moved to a different screen, which the ResizeObserver won't notice
        }
        visualiserLookup[visualiserId](ticks);
        updateAnimation();
    }

    return {
        init(_elCanvas: HTMLCanvasElement) {
            elCanvas = _elCanvas;
            ctx = elCanvas.getContext('2d', { alpha: false })!;
            updateCanvasSize();
            clearCanvas();
            new ResizeObserver(updateCanvasSize).observe(elCanvas);
        },
        getVisualiserIds(): string[] {
            return Object.keys(visualiserLookup);
        },
        setVisualiserId(id: string) {
            clearCanvas();
            if (id !== 'Phonograph') {
                snapshotMask = null;
            }
            visualiserId = id;
            updateAnimation();
        },
        start() {
            if (fadeOutTimeout) {
                clearTimeout(fadeOutTimeout);
                fadeOutTimeout = null;
            }
            isStarted = true;
            updateAnimation();
        },
        stop(delayMillis = 0) {
            if (!fadeOutTimeout) {
                fadeOutTimeout = setTimeout(() => {
                    isStarted = false;
                    updateAnimation();
                    snapshotMask = null;
                    clearCanvas();
                }, delayMillis);
            }
        }
    };
}
