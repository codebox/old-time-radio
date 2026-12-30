export const config = {
    audio : {
        smoothing: 0.8,
        fftWindowSize: 1024
    },
    // Visualiser speeds and rates are per 1/60 second, whatever the refresh rate of the screen
    visualiser: {
        fadeOutIntervalMillis: 2000,
        oscillograph: {
            bucketCount: 20,
            waveSpeed: 0.5,
            minWaveLightness: 10
        },
        phonograph: {
            bucketCount: 100,
            bucketSpread: 1.2,
            minRadius: 30,
            silenceThresholdMillis: 5 * 1000,
            gapTotal: Math.PI,
            offsetRate: 1 / 100000,
            snapshotIntervalMillis: 1000,
            gradientStartColour: 10,
            gradientStopColour: 255,
            snapshotStartColour: 100,
            snapshotStopColour: 0,
            snapshotSpeed: 1,
            snapshotFadeOutFactor: 2
        },
        spirograph: {
            bucketCount: 100,
            bucketSpread: 1.5,
            silenceThresholdMillis: 5 * 1000,
            rotationBaseValue: 0.0005,
            alphaCycleRate: 600,
            aspectRatio: 0.5,
            rotationFactor: 1 / 3,
            maxRadiusSize: 0.5,
            minRadiusSize: 0.25,
            historySize: 10,
            backgroundLoop: {
                minRadiusFactor: 0.5,
                maxRadiusFactor: 2,
                minAlpha: 0.05,
                maxAlpha: 0.15,
                offset: 0
            },
            foregroundLoop: {
                minAlpha: 0.1,
                maxAlpha: 0.4,
                offset: 0.5
            }
        }
    },
    sleepTimer: {
        fadeOutDelta: 0.02,
        fadeOutIntervalMillis: 100,
        intervals: [90,60,45,30,15]
    },
    schedule: {
        refreshIntervalMillis: 5000,
        lengthInSeconds: 12 * 60 * 60
    },
    playingNow: {
        apiCallIntervalMillis: 30 * 1000,
        infoDisplayIntervalMillis: 5 * 1000,
    },
    summary: {
        wpmReadingSpeed: 200,
        autoShowPercentage: 10
    },
    messages: {
        canned: {
            "all": [
                'All audio hosted by The Internet Archive. Find more at http://archive.org',
                'Streaming shows from the Golden Age of Radio, 24 hours a day',
                'Volume too loud? You can turn it down, click the menu ↗',
                'Please support The Internet Archive by donating at http://archive.org/donate',
                'Build your own channel with your favourite shows, click the menu ↗',
                'To change the visualiser or turn it off, click the menu ↗',
                'Are these messages annoying? You can turn them off via the menu! ↗'
            ],
            "normal": [
                'To check the channel schedules, click the menu ↗'
            ],
            "userChannel": [
                'To check the channel schedules, click the menu ↗'
            ],
            "singleShow": [
                'There are many other classic shows playing at https://oldtime.radio',
                'To check the channel schedule, click the menu ↗'
            ]
        },
        charPrintIntervalMillis: 40,
        tempMessageDurationMillis: 5000,
        tempMessageIntervalMillis: 60 * 1000
    },
    snow: {
        maxFlakeCount: 500,
        minFlakeSize: 2,
        maxFlakeSize: 8,
        maxSpinSpeed: 0.012,
        // Tumbling: each flake flips over about an axis across its face.
        tumbleSpeed: 0.02,              // average flip speed, radians per frame
        tumbleSpeedVariation: 0.5,      // each flake's speed is tumbleSpeed x (1 +/- this)
        tumbleDistanceSlowdown: 0.5,    // how much slower the most distant flakes tumble (0 = no slowdown, 1 = stopped)
        maxTumbleAxisDrift: 0.004,      // how fast the flip axis turns round, radians per frame
        minTumbleThickness: 0.2,        // how thin a flake gets edge-on (1 = never foreshortens, 0 = disappears)
        tumbleShimmer: 0.5,             // how much a flake dims edge-on (0 = none, 1 = fully transparent)
        flakeDesignCount: 8,
        maxXSpeed: 0.5,
        minYSpeed: 0.3,
        maxYSpeed: 2,
        windSpeedMax: 0.5,
        windSpeedDelta: 0.001,
        windSpeedChangeIntervalSeconds: 10,
        snowflakeAddIntervalSeconds: 0.1,
        distanceColourFade: 3
    }
};
