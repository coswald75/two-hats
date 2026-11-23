// Sends www.twohats.app to twohats.app, then serves the static pages.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === "www.twohats.app") {
      url.hostname = "twohats.app";
      return Response.redirect(url.toString(), 301);
    }
    return env.ASSETS.fetch(request);
  },
};
