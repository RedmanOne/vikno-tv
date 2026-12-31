"use strict";

// Ad and tracking hosts that are blocked on every site. A request is blocked
// when its address contains one of these followed by "/".
// tools/build-adblock-list.mjs can replace this starter list with a larger
// one made from public filter lists.
module.exports = [
    // Google
    'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'googletagservices.com',
    'adservice.google.com', 'pagead2.googlesyndication.com', 'imasdk.googleapis.com', 'google-analytics.com',
    'googletagmanager.com', 'app-measurement.com', '2mdn.net', 'admob.com',
    // Large exchanges and networks
    'adnxs.com', 'rubiconproject.com', 'pubmatic.com', 'openx.net', 'criteo.com', 'criteo.net', 'casalemedia.com',
    'taboola.com', 'outbrain.com', 'amazon-adsystem.com', 'adsrvr.org', 'smartadserver.com', 'adform.net',
    'advertising.com', 'bidswitch.net', 'indexww.com', '3lift.com', 'sharethrough.com', 'teads.tv', 'media.net',
    'moatads.com', 'scorecardresearch.com', 'quantserve.com', 'adsafeprotected.com', 'doubleverify.com',
    'yieldmo.com', 'gumgum.com', 'sovrn.com', 'lijit.com', 'contextweb.com', 'mathtag.com', 'rlcdn.com',
    'bluekai.com', 'krxd.net', 'demdex.net', 'everesttech.net', 'adroll.com', 'zedo.com', 'revcontent.com',
    'mgid.com', 'adblade.com', 'buysellads.com', 'carbonads.com', 'carbonads.net', 'adcolony.com', 'applovin.com',
    'unityads.unity3d.com', 'inmobi.com', 'vungle.com', 'chartboost.com', 'mopub.com', 'smaato.net',
    'spotxchange.com', 'spotx.tv', 'springserve.com', 'freewheel.tv', 'fwmrm.net', 'innovid.com', 'tremorhub.com',
    'adtelligent.com', 'vidoomy.com', 'undertone.com', 'onetag-sys.com', 'id5-sync.com', 'liadm.com',
    'adkernel.com', 'smilewanted.com', 'richaudience.com', 'e-planning.net', 'improvedigital.com', '360yield.com',
    'yieldlab.net', 'stickyadstv.com', 'adhigh.net', 'serving-sys.com', 'flashtalking.com', 'tapad.com',
    // Pop-ups, pop-unders and push ads, common on video sites
    'popads.net', 'popcash.net', 'propellerads.com', 'propeller-tracking.com', 'onclickads.net', 'onclkds.com',
    'adsterra.com', 'adsterratech.com', 'exoclick.com', 'exosrv.com', 'juicyads.com', 'trafficjunky.net',
    'trafficjunky.com', 'trafficstars.com', 'tsyndicate.com', 'hilltopads.net', 'hilltopads.com', 'clickadu.com',
    'adcash.com', 'ad-maven.com', 'admaven.com', 'popmyads.com', 'clickaine.com', 'galaksion.com', 'monetag.com',
    'richads.com', 'evadav.com', 'push.house', 'pushwoosh.com', 'onesignal.com', 'a-ads.com', 'bitmedia.io',
    'coinzilla.com', 'adspyglass.com', 'adxxx.com', 'ero-advertising.com', 'plugrush.com', 'twinred.com',
    'mybestclick.net', 'dolohen.com', 'highperformanceformat.com', 'profitableratecpm.com',
    'effectivegatecpm.com', 'revenuecpmgate.com', 'betteradsystem.com', 'whos.amung.us',
    // Ukraine and neighbours
    'an.yandex.ru', 'yandexadexchange.net', 'adfox.ru', 'ads.adfox.ru', 'mc.yandex.ru', 'adriver.ru',
    'begun.ru', 'marketgid.com', 'lentainform.com', 'traffim.com', 'admixer.net', 'adpartner.pro', 'recreativ.ru',
    'directadvert.ru', 'adlabs.ru', 'tns-counter.ru', 'top.mail.ru', 'ad.mail.ru', 'buzzoola.com', 'relap.io',
    'smi2.ru', 'smi2.net', 'kadam.net', 'teasernet.com', 'redtram.com', 'novostimira.biz', 'gnezdo.ru',
    'adnow.com', 'oblivki.biz', 'viadata.store', 'betweendigital.com', 'otm-r.com', 'hybrid.ai', 'getintent.com',
    'bigmir.net/ads', 'holder.com.ua', 'idealmedia.io', 'idealmedia.com', 'tovarro.com',
    'luxup.ru', 'luxupcdnc.com', 'franecki.net', 'mobtop.ru', 'vidroll.ru', 'moevideo.net', 'videonow.ru',
    'pladform.ru/adv', 'utraff.com', 'clickscloud.net', 'wpadmngr.com', 'acint.net', 'vak345.com',
    // Analytics and beacons that only track
    'hotjar.com', 'mixpanel.com', 'segment.io', 'amplitude.com', 'fullstory.com', 'mouseflow.com',
    'crazyegg.com', 'chartbeat.com', 'newrelic.com', 'nr-data.net', 'bugsnag.com', 'facebook.net/en_US/fbevents',
    'connect.facebook.net/signals', 'analytics.tiktok.com', 'ads-twitter.com', 'analytics.twitter.com',
    'bat.bing.com', 'clarity.ms', 'snap.licdn.com', 'px.ads.linkedin.com', 'ct.pinterest.com'
];
