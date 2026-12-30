import { buildClock } from './clock.mjs';
import { shuffle } from './utils.mjs';
import type { VisualiserDataFactory, AudioDataSource, AudioDataSourceBuilder } from './types.mjs';

export function buildVisualiserDataFactory(dataSource: () => Uint8Array): VisualiserDataFactory {
    const MAX_FREQ_DATA_VALUE = 255;
    const clock = buildClock();

    function bucketIndexes(valueCount: number, bucketCount: number, p: number): number[] {
        /*
         Each time we sample the audio we get 512 separate values, each one representing the volume for a certain part of the
         audio frequency range. In order to visualise this data nicely we usually want to aggregate the data into 'buckets' before
         displaying it (for example, if we want to display a frequency bar graph we probably don't want it to have 512 bars).
         The simplest way to do this is by dividing the range up into equal sized sections (eg aggregating the 512 values
         into 16 buckets of size 32), however for the audio played by this site this tends to give lop-sided visualisations because
         low frequencies are much more common.

         This function calculates a set of bucket sizes which distribute the frequency values in a more interesting way, spreading the
         low frequency values over a larger number of buckets, so they are more prominent in the visualisation, without discarding any
         of the less common high frequency values (they just get squashed into fewer buckets, giving less 'dead space' in the visualisation).

         The parameter 'p' determines how much redistribution is performed. A 'p' value of 1 gives uniformly sized buckets (ie no
         redistribution), as 'p' is increased more and more redistribution is performed.

         Note that the function may return fewer than the requested number of buckets. Bucket sizes are calculated as floating-point values,
         but since non-integer bucket sizes make no sense, these values get rounded up and then de-duplicated which may result in some getting
         discarded.
         */
        let unroundedBucketSizes: number[];

        if (p === 1) {
            unroundedBucketSizes = new Array(bucketCount).fill(valueCount / bucketCount);
        } else {
            const total = (1 - Math.pow(p, bucketCount)) / (1 - p);
            unroundedBucketSizes = new Array(bucketCount).fill(0).map((_, i) => valueCount * Math.pow(p, i) / total);
        }

        let total = 0;
        const indexes = unroundedBucketSizes.map(size => {
            return Math.floor(total += size);
        });

        return [...new Set(indexes)];
    }

    function buildAudioDataSource(bucketCount: number | undefined, redistribution: number, activityThresholdMillis: number | undefined, shuffleBuckets: boolean): AudioDataSource {
        const shuffledIndexes = shuffle(Array.from(Array(bucketCount || 0).keys())),
            activityTimestamps = new Array(bucketCount || 0).fill(0);
        let inputLength = -1,
            ranges: { start: number; end: number; divisor: number }[] = [];

        // Only the input length and configuration determine the ranges and their display order.
        function prepareRanges(length: number) {
            const indexes = bucketCount ? bucketIndexes(length, bucketCount, redistribution) : Array.from({ length }, (_, i) => i);
            const ordered = indexes.map((last, i) => {
                const start = i === 0 ? 0 : indexes[i - 1] + 1;
                // Preserve the original inclusive bucket weights, even when the final index rounds to length.
                return { start, end: Math.min(last + 1, length), divisor: (last + 1 - start) * MAX_FREQ_DATA_VALUE };
            });
            ranges = shuffleBuckets && bucketCount ? shuffledIndexes.filter(i => i < ordered.length).map(i => ordered[i]) : ordered;
            inputLength = length;
        }

        return {
            get(): number[] {
                const rawData = dataSource(),
                    now = clock.nowMillis();
                if (rawData.length !== inputLength) {
                    prepareRanges(rawData.length);
                }

                // Spirograph keeps earlier frames, so each frame needs its own result array.
                const result: number[] = [];
                for (let i = 0; i < ranges.length; i++) {
                    const { start, end, divisor } = ranges[i];
                    let sum = 0;
                    for (let j = start; j < end; j++) {
                        sum += rawData[j];
                    }
                    if (activityThresholdMillis) {
                        if (sum) {
                            activityTimestamps[i] = now;
                        } else if (now - (activityTimestamps[i] ?? 0) >= activityThresholdMillis) {
                            continue;
                        }
                    }
                    result.push(sum / divisor);
                }
                return result;
            }
        };
    }

    return {
        audioDataSource(): AudioDataSourceBuilder {
            let bucketCount: number | undefined,
                redistribution = 1,
                activityThresholdMillis: number | undefined,
                shuffleBuckets = false;

            return {
                withBucketCount(count: number) {
                    bucketCount = count;
                    return this;
                },
                withRedistribution(p: number) {
                    redistribution = p;
                    return this;
                },
                withFiltering(threshold: number) {
                    activityThresholdMillis = threshold;
                    return this;
                },
                withShuffling() {
                    shuffleBuckets = true;
                    return this;
                },
                build(): AudioDataSource {
                    return buildAudioDataSource(bucketCount, redistribution, activityThresholdMillis, shuffleBuckets);
                }
            };
        }
    };
}
