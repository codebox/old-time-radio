import { config } from './config.mjs';
import { buildEventSource } from './events.mjs';
import {
    EVENT_NEW_MESSAGE,
    EVENT_SHOW_SUMMARY,
    EVENT_HIDE_SUMMARY,
    EVENT_CLEAR_SUMMARY,
    SUMMARY_LINK_CLICK,
    EVENT_AUDIO_TRACK_LOADED,
    EVENT_AUDIO_PLAY_STARTED,
    EVENT_AUDIO_TRACK_ENDED,
    EVENT_AUDIO_ERROR,
    EVENT_SLEEP_TIMER_CLICK,
    EVENT_SLEEP_TIMER_TICK,
    EVENT_SLEEP_TIMER_DONE,
    EVENT_CHANNEL_BUTTON_CLICK,
    EVENT_MENU_OPEN_CLICK,
    EVENT_MENU_CLOSE_CLICK,
    EVENT_VOLUME_UP_CLICK,
    EVENT_VOLUME_DOWN_CLICK,
    EVENT_PREF_INFO_MESSAGES_CLICK,
    EVENT_PREF_NOW_PLAYING_CLICK,
    EVENT_PREF_SHOW_SUMMARY_CLICK,
    EVENT_WAKE_UP,
    EVENT_SCHEDULE_BUTTON_CLICK,
    EVENT_STATION_BUILDER_SHOW_CLICK,
    EVENT_STATION_BUILDER_PLAY_COMMERCIALS_CLICK,
    EVENT_STATION_BUILDER_CREATE_CHANNEL_CLICK,
    EVENT_STATION_BUILDER_GO_TO_CHANNEL_CLICK,
    EVENT_STATION_BUILDER_ADD_CHANNEL_CLICK,
    EVENT_STATION_BUILDER_DELETE_STATION_CLICK,
    EVENT_VISUALISER_BUTTON_CLICK
} from './events.mjs';
import { buildStateMachine, STATE_LOADING_TRACK, STATE_PLAYING, STATE_IDLE, STATE_TUNING_IN, STATE_ERROR, STATE_GOING_TO_SLEEP, STATE_SLEEPING } from './stateMachine.mjs';
import { buildModel } from './model.mjs';
import { buildView } from './view.mjs';
import { buildService } from './service.mjs';
import { buildAudioPlayer } from './audioPlayer.mjs';
import { buildVisualiserDataFactory } from './visualiserData.mjs';
import { buildVisualiser } from './visualiser.mjs';
import { buildMessageManager } from './messageManager.mjs';
import { buildSummaryManager } from './summaryManager.mjs';
import { buildSleepTimer } from './sleepTimer.mjs';
import { shuffle } from './utils.mjs';
import type { StateMachine, EventSource, Channel, ChannelId, StationBuilderShow, Show } from './types.mjs';

/* 0.2 seconds of silence (8kbps mono mp3), inlined as a data url so the iOS workaround below doesn't
need a network request or a checked-in binary. It only ever gets loaded, never played. */
const SILENT_MP3_DATA_URL = 'data:audio/mpeg;base64,SUQzBAAAAAAAIlRTU0UAAAAOAAADTGF2ZjYyLjMuMTAwAAAAAAAAAAAAAAD/83DAAAAAAAAAAAAASW5mbwAAAA8AAAAKAAABvAB3d3d3d3d3d3eHh4eHh4eHh4eHlpaWlpaWlpaWlqWlpaWlpaWlpaW0tLS0tLS0tLS0w8PDw8PDw8PDw9LS0tLS0tLS0tLh4eHh4eHh4eHh8PDw8PDw8PDw8P////////////8AAAAATGF2YzYyLjExAAAAAAAAAAAAAAAAJAMGAAAAAAAAAbzs8qKyAAAAAAAAAAAAAAAAAP/zEMQAAAADSAAAAABMQU1FMy4xMDBVVVVV//MSxA0AAANIAAAAAFVVVVVVVVVVVVVVVVVV//MQxBsAAANIAAAAAFVVVVVVVVVVVVVVVVX/8xDEKAAAA0gAAAAAVVVVVVVVVVVVVVVVVf/zEMQ1AAADSAAAAABVVVVVVVVVVVVVVVVV//MQxEIAAANIAAAAAFVVVVVVVVVVVVVVVVX/8xDETwAAA0gAAAAAVVVVVVVVVVVVVVVVVf/zEMRcAAADSAAAAABVVVVVVVVVVVVVVVVV//MQxGkAAANIAAAAAFVVVVVVVVVVVVVVVVX/8xLEdgAAA0gAAAAAVVVVVVVVVVVVVVVVVVU=';

window.onload = () => {
    const model = buildModel(),
        stateMachine = buildStateMachine(),
        view = buildView(eventSource('view'), model),
        service = buildService(),
        audioPlayer = buildAudioPlayer(model.maxVolume, eventSource('audio')),
        visualiserDataFactory = buildVisualiserDataFactory(audioPlayer.getData.bind(audioPlayer)),
        visualiser = buildVisualiser(visualiserDataFactory),
        messageManager = buildMessageManager(model, eventSource('msg')),
        summaryManager = buildSummaryManager(eventSource('summary')),
        sleepTimer = buildSleepTimer(eventSource('sleep'));

    function eventSource(name: string): EventSource {
        return buildEventSource(name, stateMachine);
    }

    function onError(error: unknown) {
        console.error(error);
        stateMachine.error();
        model.selectedChannelId = model.playlist = model.track = null;
        audioPlayer.stop();
        visualiser.stop();
        tempMessageTimer.stop();
        scheduleRefresher.stop();
        playingNowTimer.stop();
        view.setNoChannelSelected();
        view.hideDownloadLink();
        view.showError(error);
        startSnowMachineIfAppropriate();
        messageManager.showError();
        summaryManager.clear();
    }

    function startSnowMachineIfAppropriate() {
        function getSnowIntensityForToday(day: number, month: number): number | undefined {
            if (month === 11) {
                if (day <= 25) {
                    return 1 - (25 - day) / 25;
                } else {
                    return (32 - day) / 7;
                }
            }
            return undefined;
        }
        const today = new Date(),
            snowIntensity = getSnowIntensityForToday(today.getDate(), today.getMonth());
        if (snowIntensity) {
            view.startSnowMachine(snowIntensity);
        }
    }

    function toUrls(archiveUrl: string): string[] {
        const fallbackUrl = archiveUrl.replace('https://archive.org/download/', 'https://oldtime.radio/audio/');
        return [archiveUrl, fallbackUrl];
    }

    function loadNextFromPlaylist() {
        function playNextFromPlaylist() {
            const nextItem = model.playlist!.shift()!;
            model.track = nextItem;
            audioPlayer.load(toUrls(nextItem.url as string));
            stateMachine.loadingTrack();
        }

        if (model.playlist && model.playlist.length) {
            playNextFromPlaylist();

        } else {
            playingNowTimer.stop();
            stateMachine.tuningIn();
            const channelId = model.selectedChannelId!;
            service.getPlaylistForChannel(channelId).then(playlist => {
                if (channelId !== model.selectedChannelId) {
                    return; // a different channel was selected while this playlist was loading
                }
                model.playlist = playlist.list;
                model.nextTrackOffset = playlist.initialOffset;
                playNextFromPlaylist();

            }).catch(error => {
                if (channelId === model.selectedChannelId) {
                    onError(error);
                }
            });
        }
    }

    // Message Manager event handler
    messageManager.on(EVENT_NEW_MESSAGE).then(event => {
        const { text } = (event as Event & { data: { text: string } }).data;
        view.showMessage(text);
    });

    summaryManager.on(EVENT_SHOW_SUMMARY).then(event => {
        const summaryText = (event as Event & { data: string }).data;
        view.showEpisodeSummary(summaryText);
        view.showSummaryLink();
    });

    summaryManager.on(EVENT_HIDE_SUMMARY).then(() => {
        view.hideEpisodeSummary();
    });

    summaryManager.on(EVENT_CLEAR_SUMMARY).then(() => {
        view.hideEpisodeSummary();
        view.hideSummaryLink();
    });

    view.on(SUMMARY_LINK_CLICK).then(() => {
        summaryManager.toggle();
    });

    // Audio Player event handlers
    audioPlayer.on(EVENT_AUDIO_TRACK_LOADED).ifState(STATE_LOADING_TRACK).then(() => {
        view.stopSnowMachine();
        visualiser.start();
        audioPlayer.play(model.nextTrackOffset as number);
        view.showDownloadLink(model.track!.url!);
        const hasSummary = !!model.track!.summaryMedium,
            tuningInPartWayThrough = (model.nextTrackOffset as number) > (model.track!.duration * config.summary.autoShowPercentage / 100);
        if (hasSummary) {
            summaryManager.setText(model.track!.summaryMedium as string);
            view.showSummaryLink();
            if (tuningInPartWayThrough && model.showSummaryWhenTuningIn) {
                summaryManager.showAndThenHide();
            }
        }
        model.nextTrackOffset = null;
    });

    audioPlayer.on(EVENT_AUDIO_PLAY_STARTED).ifState(STATE_LOADING_TRACK).then(() => {
        stateMachine.playing();
        view.setChannelLoaded(model.selectedChannelId!);
        messageManager.showNowPlaying(model.track);
    });

    audioPlayer.on(EVENT_AUDIO_TRACK_ENDED).ifState(STATE_PLAYING).then(() => {
        summaryManager.clear();
        loadNextFromPlaylist();
    });

    audioPlayer.on(EVENT_AUDIO_ERROR).ifState(STATE_LOADING_TRACK).then(event => {
        onError((event as Event & { data: unknown }).data);
    });

    audioPlayer.on(EVENT_AUDIO_ERROR).ifState(STATE_PLAYING).then(() => {
        // The current track died part-way through and all of its fallback urls failed too -
        // skip to the next track rather than stalling silently (if loading that also fails,
        // the LOADING_TRACK error handler above takes over and shows the error state)
        console.error('Audio failed mid-playback and could not be recovered, skipping to next track');
        summaryManager.clear();
        loadNextFromPlaylist();
    });

    // Sleep Timer event handlers
    sleepTimer.on(EVENT_SLEEP_TIMER_TICK).then(event => {
        const secondsLeft = (event as Event & { data: number }).data;
        view.updateSleepTimer(secondsLeft);
    });

    sleepTimer.on(EVENT_SLEEP_TIMER_DONE).ifState(STATE_PLAYING).then(() => {
        view.sleep();
        visualiser.stop();
        tempMessageTimer.stop();
        messageManager.showSleeping();
        summaryManager.clear();
        scheduleRefresher.stop();

        const interval = setInterval(() => {
            if (stateMachine.state === STATE_GOING_TO_SLEEP) {
                const newVolume = audioPlayer.getVolume() - config.sleepTimer.fadeOutDelta;
                if (newVolume > 0) {
                    audioPlayer.setVolume(newVolume);
                } else {
                    model.selectedChannelId = model.track = model.playlist = null;
                    audioPlayer.stop();
                    view.hideDownloadLink();
                    view.setNoChannelSelected();
                    stateMachine.sleeping();
                }
            } else {
                clearInterval(interval);
            }
        }, config.sleepTimer.fadeOutIntervalMillis);

        stateMachine.goingToSleep();
    });

    sleepTimer.on(EVENT_SLEEP_TIMER_DONE).ifState(STATE_IDLE, STATE_TUNING_IN, STATE_LOADING_TRACK, STATE_ERROR).then(() => {
        view.sleep();
        view.stopSnowMachine();
        model.selectedChannelId = model.track = model.playlist = null;
        view.setNoChannelSelected();
        view.hideDownloadLink();
        tempMessageTimer.stop();
        messageManager.showSleeping();
        summaryManager.clear();
        visualiser.stop();
        playingNowTimer.stop();
        scheduleRefresher.stop();

        stateMachine.sleeping();
    });

    // View event handlers
    view.on(EVENT_CHANNEL_BUTTON_CLICK).then(event => {
        const channelId = (event as Event & { data: ChannelId }).data;

        if (channelId === model.selectedChannelId) {
            model.selectedChannelId = model.playlist = model.track = model.nextTrackOffset = null;

            audioPlayer.stop();

            view.setNoChannelSelected();
            view.hideDownloadLink();
            visualiser.stop(config.visualiser.fadeOutIntervalMillis);
            startSnowMachineIfAppropriate();
            playingNowTimer.startIfApplicable();

            messageManager.showSelectChannel();
            summaryManager.clear();

            stateMachine.idle();

        } else {
            model.selectedChannelId = channelId;
            model.playlist = model.track = model.nextTrackOffset = null;

            view.setChannelLoading(model.selectedChannelId);
            const channel = model.channels!.find(channel => channel.id === model.selectedChannelId);
            messageManager.showTuningInToChannel(channel!.name);
            summaryManager.clear();
            view.hideDownloadLink();

            /* Hack to make iOS web audio work, starting around iOS 15.5 browsers refuse to play media loaded from
            within an AJAX event handler (such as loadNextFromPlaylist -> service.getPlaylistForChannel) but if we load
            something (anything) outside the callback without playing it, then subsequent load/plays from within the
            callback all work - Godammit Safari */
            audioPlayer.load(SILENT_MP3_DATA_URL);

            loadNextFromPlaylist();
        }
    });

    view.on(EVENT_MENU_OPEN_CLICK).then(() => {
        summaryManager.hide();
        view.openMenu();
        if (model.selectedChannelId) {
            model.selectedScheduleChannelId = model.selectedChannelId;
            view.updateScheduleChannelSelection(model.selectedScheduleChannelId);
            scheduleRefresher.start();
        }
    });

    view.on(EVENT_MENU_CLOSE_CLICK).then(() => {
        view.closeMenu();
        model.selectedScheduleChannelId = null;
        view.updateScheduleChannelSelection();
        view.hideSchedule();
        scheduleRefresher.stop();
    });

    function applyModelVolume() {
        view.updateVolume(model.volume, model.minVolume, model.maxVolume);
        audioPlayer.setVolume(model.volume);
        model.save();
    }

    function applyModelPrefs() {
        view.updatePrefInfoMessages(model.showInfoMessages);
        view.updatePrefNowPlayingMessages(model.showNowPlayingMessages);
        view.updatePrefShowSummaryWhenTuningIn(model.showSummaryWhenTuningIn);
        model.save();
    }

    function applyModelVisualiser() {
        view.updateVisualiserId(model.visualiserId);
        visualiser.setVisualiserId(model.visualiserId);
        model.save();
    }

    view.on(EVENT_VOLUME_UP_CLICK).then(() => {
        model.volume++;
        applyModelVolume();
    });

    view.on(EVENT_VOLUME_DOWN_CLICK).then(() => {
        model.volume--;
        applyModelVolume();
    });

    view.on(EVENT_PREF_INFO_MESSAGES_CLICK).then(() => {
        if (model.showInfoMessages = !model.showInfoMessages) {
            tempMessageTimer.startIfApplicable();
        } else {
            tempMessageTimer.stop();
        }

        applyModelPrefs();
    });

    view.on(EVENT_PREF_NOW_PLAYING_CLICK).then(() => {
        if (model.showNowPlayingMessages = !model.showNowPlayingMessages) {
            playingNowTimer.startIfApplicable();
        } else {
            playingNowTimer.stop();
        }

        applyModelPrefs();
    });

    view.on(EVENT_PREF_SHOW_SUMMARY_CLICK).then(() => {
        model.showSummaryWhenTuningIn = !model.showSummaryWhenTuningIn;
        applyModelPrefs();
    });

    const tempMessageTimer = (() => {
        let interval: ReturnType<typeof setInterval> | null = null;

        return {
            startIfApplicable() {
                if (!interval && model.showInfoMessages) {
                    interval = setInterval(() => {
                        messageManager.showTempMessage();
                    }, config.messages.tempMessageIntervalMillis);
                }
            },
            stop() {
                if (interval) {
                    clearInterval(interval);
                    interval = null;
                }
            }
        };
    })();

    const playingNowTimer = (() => {
        let timerId: ReturnType<typeof setInterval> | null,
            channelIds: ChannelId[],
            starting = false;

        function updatePlayingNowDetails() {
            service.getPlayingNow(channelIds).then(playingNow => {
                if (playingNow) {
                    view.updatePlayingNowDetails(playingNow);
                }
            }).catch(error => console.error('Failed to update playing-now details', error));
        }

        return {
            startIfApplicable() {
                // 'playing now' details are only shown while no channel is selected, they would sit on top of the visualiser otherwise
                if (!timerId && !starting && model.showNowPlayingMessages && !model.selectedChannelId) {
                    channelIds = shuffle(model.channels!.map(c => c.id));
                    if (channelIds.length > 1) {
                        // Only show 'playing now' details if there are multiple channels
                        starting = true;
                        service.getPlayingNow(channelIds).then(playingNow => {
                            if (!starting) {
                                return; // stop() was called while the initial request was in flight
                            }
                            starting = false;
                            view.showPlayingNowDetails(playingNow);
                            timerId = setInterval(updatePlayingNowDetails, config.playingNow.apiCallIntervalMillis);
                        }).catch(error => {
                            starting = false;
                            console.error('Failed to fetch playing-now details', error);
                        });
                    }
                }
            },
            stop() {
                starting = false;
                if (timerId) {
                    clearInterval(timerId);
                    timerId = null;
                    view.hidePlayingNowDetails();
                }
            }
        };
    })();

    view.on(EVENT_SLEEP_TIMER_CLICK).then(event => {
        const minutes = (event as Event & { data: number }).data;
        if (minutes === sleepTimer.getMinutesRequested()) {
            // the already-selected button has been clicked a second time, so turn it off
            sleepTimer.stop();
            view.clearSleepTimer();
        } else {
            sleepTimer.start(minutes);
            view.startSleepTimer();
        }
    });

    view.on(EVENT_WAKE_UP).ifState(STATE_GOING_TO_SLEEP).then(() => {
        view.wakeUp();
        visualiser.start();
        audioPlayer.setVolume(model.volume);
        tempMessageTimer.startIfApplicable();

        messageManager.showNowPlaying(model.track);
        stateMachine.playing();
    });

    view.on(EVENT_WAKE_UP).ifState(STATE_SLEEPING).then(() => {
        view.wakeUp();
        startSnowMachineIfAppropriate();
        audioPlayer.setVolume(model.volume);
        tempMessageTimer.startIfApplicable();
        playingNowTimer.startIfApplicable();

        messageManager.showSelectChannel();
        stateMachine.idle();
    });

    const scheduleRefresher = (() => {
        let interval: ReturnType<typeof setInterval> | null = null;

        const refresher = {
            start() {
                this.refreshNow();
                if (!interval) {
                    interval = setInterval(() => {
                        refresher.refreshNow();
                    }, config.schedule.refreshIntervalMillis);
                }
            },
            refreshNow() {
                const channelId = model.selectedScheduleChannelId;
                if (channelId) {
                    service.getPlaylistForChannel(channelId, config.schedule.lengthInSeconds).then(schedule => {
                        if (channelId === model.selectedScheduleChannelId) {
                            view.displaySchedule(schedule);
                        }
                    }).catch(error => console.error(`Failed to fetch schedule for channel ${channelId}`, error));
                }
            },
            stop() {
                if (interval) {
                    clearInterval(interval);
                    interval = null;
                }
            }
        };
        return refresher;
    })();

    view.on(EVENT_SCHEDULE_BUTTON_CLICK).then(event => {
        const channelId = (event as Event & { data: ChannelId }).data,
            selectedChannelWasClicked = model.selectedScheduleChannelId === channelId;

        // clicking the channel that was already selected should de-select it, leaving no channel selected
        const selectedChannel = selectedChannelWasClicked ? null : channelId;
        model.selectedScheduleChannelId = selectedChannel;
        view.updateScheduleChannelSelection(selectedChannel);

        if (selectedChannel) {
            scheduleRefresher.start();

        } else {
            view.hideSchedule();
            scheduleRefresher.stop();
        }
    });

    view.on(EVENT_STATION_BUILDER_SHOW_CLICK).then(event => {
        const clickedShow = (event as Event & { data: StationBuilderShow }).data;
        model.stationBuilder.shows.filter(show => show.id === clickedShow.id).forEach(show => show.selected = !show.selected);
        view.updateStationBuilderShowSelections(model.stationBuilder);
    });

    view.on(EVENT_STATION_BUILDER_PLAY_COMMERCIALS_CLICK).then(() => {
        const includeCommercials = !model.stationBuilder.includeCommercials;
        model.stationBuilder.includeCommercials = includeCommercials;
        view.updateStationBuilderIncludeCommercials(model.stationBuilder);
    });

    view.on(EVENT_STATION_BUILDER_CREATE_CHANNEL_CLICK).then(() => {
        const selectedShowIndexes = model.stationBuilder.shows.filter(show => show.selected).map(show => show.index);
        if (model.stationBuilder.includeCommercials) {
            selectedShowIndexes.push(...model.stationBuilder.commercialShowIndexes);
        }

        service.getChannelCodeForShows(selectedShowIndexes).then(channelCode => {
            // Only clear the selections once the channel has actually been created,
            // so a failed request doesn't throw away the user's choices
            model.stationBuilder.shows.forEach(show => show.selected = false);
            view.updateStationBuilderShowSelections(model.stationBuilder);

            model.stationBuilder.savedChannelCodes.push(channelCode);
            view.updateStationBuilderStationDetails(model.stationBuilder);
        }).catch(error => console.error('Failed to create channel', error));
    });

    view.on(EVENT_STATION_BUILDER_GO_TO_CHANNEL_CLICK).then(() => {
        window.location.href = `/?channels=${model.stationBuilder.savedChannelCodes.join(',')}`;
    });

    view.on(EVENT_STATION_BUILDER_ADD_CHANNEL_CLICK).then(() => {
        view.addAnotherStationBuilderChannel();
    });

    view.on(EVENT_STATION_BUILDER_DELETE_STATION_CLICK).then(() => {
        model.stationBuilder.savedChannelCodes.length = 0;
        view.updateStationBuilderStationDetails(model.stationBuilder);
    });

    view.on(EVENT_VISUALISER_BUTTON_CLICK).then(event => {
        const visualiserId = (event as Event & { data: string }).data;
        model.visualiserId = visualiserId;
        applyModelVisualiser();
    });

    function getChannels(): Promise<Channel[]> {
        messageManager.showLoadingChannels();

        const urlChannelCodes = new URLSearchParams(window.location.search).get('channels');
        if (urlChannelCodes) {
            model.setModelUserChannels();

            const channels: Channel[] = urlChannelCodes.split(',').map((code, i) => {
                return {
                    id: code as ChannelId,
                    name: `Channel ${i + 1}`,
                    userChannel: true
                };
            });
            return Promise.resolve(channels);

        } else {
            const pathParts = window.location.pathname.split('/');
            if (pathParts[1] === 'listen-to') {
                model.setModeSingleShow();

                const showId = pathParts[2].toLowerCase(),
                    showObject = model.shows!.find((show: Show) => show.id === showId);

                view.addShowTitleToPage(showObject!.name as string);

                // Generate channel code on-demand for single-show channel
                return service.getChannelCodeForShows([showObject!.index]).then(channelCode => [{
                    id: channelCode as ChannelId,
                    name: showObject!.name as string,
                    userChannel: true
                }]);

            } else {
                model.setModeNormal();

                return service.getChannels().then(channelIds => {
                    return channelIds.map(channelId => {
                        return {
                            id: channelId as ChannelId,
                            name: channelId as string,
                            userChannel: false
                        };
                    });
                });
            }
        }
    }

    // State Machine event handlers
    function startUp() {
        stateMachine.initialising();
        model.channels = model.selectedChannelId = model.playlist = model.track = null;

        applyModelVolume();

        view.setVisualiser(visualiser);
        view.setVisualiserIds(visualiser.getVisualiserIds());
        applyModelVisualiser();
        applyModelPrefs();

        startSnowMachineIfAppropriate();

        service.getShowList()
            .then(shows => {
                // Shows now come enriched from the API
                model.shows = shows;

                model.stationBuilder.shows = [...shows.filter(show => !show.isCommercial).map(show => {
                    return {
                        id: show.id,
                        index: show.index,
                        name: show.name,
                        selected: false,
                        channels: show.channels
                    };
                })];

                view.populateStationBuilderShows(model.stationBuilder);

                return getChannels();
            })
            .then(channels => {
                model.channels = channels;
                view.setChannels(model.channels);
                tempMessageTimer.startIfApplicable();
                messageManager.init();
                messageManager.showSelectChannel();
                playingNowTimer.startIfApplicable();

                stateMachine.idle();
            })
            .catch(onError);
    }
    startUp();
};
