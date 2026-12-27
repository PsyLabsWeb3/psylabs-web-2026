export interface Playlist {
    title: string;
    url: string;
}

/**
 * SoundCloud playlists for the room sound system and the desktop music window.
 * The sound system plays the first one, in a loop, until the visitor turns it off.
 * Public playlist: its page URL is enough, https://soundcloud.com/<user>/sets/<playlist>.
 */
export const playlists: Playlist[] = [
    { title: 'Vaporwave', url: 'https://soundcloud.com/super_robin/sets/legit-vaporwave' },
];
