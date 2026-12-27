export interface Playlist {
    title: string;
    url: string;
    /** Only for private playlists. It ends up in the page, so visitors can see it. */
    secretToken?: string;
}

/**
 * SoundCloud playlists for the room sound system and the desktop music window.
 * The sound system plays the first one, in a loop, until the visitor turns it off.
 * Public playlist: its page URL is enough, https://soundcloud.com/<user>/sets/<playlist>.
 * Private playlist: use the API URL and secret_token from SoundCloud's "Embed" code.
 */
export const playlists: Playlist[] = [
    { title: 'Psy Labs Music', url: 'https://api.soundcloud.com/playlists/2351917986' },
];
