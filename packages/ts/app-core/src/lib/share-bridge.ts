/**
 * Native OS share bridge — opens the platform share sheet (iOS Share Pane /
 * Android Sharesheet) so the user can hand a bit of text (e.g. a Pendi invite
 * link) to any contact or app the OS offers. Provided by the MOBILE shell only;
 * web and desktop leave it undefined, and the "Invite to Pendi" action that uses
 * it stays hidden there. Its presence doubles as the mobile-native signal for
 * shared code (which otherwise can't tell it's on a phone).
 */
export interface ShareBridge {
	/** Share plain text via the OS share sheet (no contacts permission needed —
	 *  the user picks the recipient/app in the system UI). */
	shareText(text: string): Promise<void>;
}
