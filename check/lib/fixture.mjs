/**
 * Test documents. The fixture is deliberately dumb: a YouTube-shaped shell
 * (movie_player, feed custom elements, one video) plus recording stubs for the
 * player APIs the script calls. No YouTube code is loaded, so a green browser
 * gate proves TubeForge's own behavior rather than a live-site snapshot.
 */

export const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>TubeForge fixture</title>
</head>
<body>
  <div id="movie_player" class="html5-video-player">
    <video muted playsinline disablepictureinpicture disableremoteplayback controlslist="nodownload"></video>
    <img id="player-img" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="">
  </div>
  <ytd-app style="display:block">
    <div id="feed" style="scrollbar-width: thin;">
      <ytd-rich-item-renderer><div>first card</div></ytd-rich-item-renderer>
      <ytd-rich-item-renderer><div>second card</div></ytd-rich-item-renderer>
      <ytd-video-renderer><div>row</div></ytd-video-renderer>
      <ytd-comment-thread-renderer><div>comment</div></ytd-comment-thread-renderer>
      <img id="feed-img" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="">
      <input id="tf-check" type="checkbox" style="appearance: none;">
    </div>
  </ytd-app>
  <script>
    window.__fixtureQualityCalls = [];
    const player = document.getElementById("movie_player");
    player.setPlaybackQualityRange = function (min, max) {
      window.__fixtureQualityCalls.push({ min, max });
      window.__fixtureQuality = max;
    };
    player.setPlaybackQuality = function (quality) {
      window.__fixtureQualityCalls.push({ min: null, max: quality });
      window.__fixtureQuality = quality;
    };
  </script>
</body>
</html>
`;

export const FIXTURE_PATH = "/tf-fixture.html";

export function fixtureUrl(baseUrl, { enabled = true } = {}) {
  return `${baseUrl}${FIXTURE_PATH}${enabled ? "?tf-fixture=1" : ""}`;
}
