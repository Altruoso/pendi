<script lang="ts">
	import { onMount } from 'svelte';
	import { z } from 'zod';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import { DELETE_ACCOUNT_PHRASE } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import Notice from '@pendi/ui/notice';
	import { TriangleAlert } from '@lucide/svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { ACCOUNT_ERROR } from '$lib/account-copy.js';
	import { runtime } from '$lib/runtime.js';
	import { subscription } from '$lib/subscription.svelte.js';
	import { manageStoreSubscriptions } from '$lib/store-purchase.js';
	import { storeDisplayName } from '$lib/manage-routing.js';

	// On-device there is no account or server: "delete" means erasing this
	// device's local profile + embedded data, confirmed by the typed phrase.
	const onDevice = runtime.mode() === 'on-device';

	let open = $state(false);

	// Store-billing awareness: deleting the Pendi account CANNOT cancel an App
	// Store / Google Play subscription — only the user can, in their store
	// account — so a store-billed user gets a loud warning (never a block:
	// deletion stays available, per Apple 5.1.1(v)). Hydrate fresh entitlement
	// and probe which store THIS device buys through (the in-app manage sheet
	// may only open for the matching platform). Hosted accounts only.
	let devicePlatform = $state<'ios' | 'android' | undefined>(undefined);
	onMount(() => {
		if (onDevice) return;
		void subscription.hydrate();
		void runtime
			.iap()
			?.isSupported()
			.then((s) => {
				if (s.supported && s.platform !== 'unsupported') devicePlatform = s.platform;
			})
			.catch(() => undefined);
	});
	const storeBilled = $derived.by(() => {
		if (onDevice) return undefined;
		const on = subscription.manageOn;
		return on === 'ios' || on === 'android' ? on : undefined;
	});
	const storeName = $derived(storeBilled ? storeDisplayName(storeBilled) : '');
	let managing = $state(false);
	async function manageInStore() {
		managing = true;
		try {
			await manageStoreSubscriptions();
		} catch {
			toast.error('Could not open the store subscription settings.');
		} finally {
			managing = false;
		}
	}

	// Whether the account has a password (a `credential` provider) decides which
	// confirmation the dialog asks for. On any error, assume it does — so the
	// weaker typed-phrase path is never offered to someone who has a password.
	// On-device skips the (server) check entirely and always uses the typed phrase.
	const passwordCheck = onDevice
		? Promise.resolve(false)
		: auth
				.listLinkedAccounts()
				.then((accounts) => accounts.some((a) => a.providerId === 'credential'))
				.catch(() => true);

	async function finishDeleted() {
		open = false;
		toast.success('Your account has been deleted.');
		await goto(resolve('/'));
	}

	// Local wipe: erase the embedded db + forget the profile, then land on a
	// fresh /welcome. Best-effort — surface any failure rather than silently no-op.
	async function eraseDevice() {
		try {
			await runtime.wipeLocal()?.();
			open = false;
			toast.success('Everything on this device has been erased.');
			// conn is cleared (mode=null) inside wipeLocal, so the native shell
			// funnels '/' to a fresh /welcome (no "Continue as …" resume).
			await goto(resolve('/'));
		} catch (e) {
			toast.error(errorMessage(e, ACCOUNT_ERROR.eraseDevice));
		}
	}

	// ── Password path: accounts with a `credential` (email/password) ───────────
	//
	// Both delete paths read the reason through `errorMessage`. Re-entering a
	// password here is a CONFIRMATION, not a login: the session already proves who
	// this is, so "Invalid password" tells the owner they mistyped and tells an
	// attacker nothing they did not already have. The freshness refusals get warm
	// copy in `auth.svelte.ts` before they ever reach this catch.
	const PasswordForm = z.object({
		password: z.string().min(1, 'Enter your password to confirm')
	});
	const pwForm = superForm(defaults(zod4(PasswordForm)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		validators: zod4Client(PasswordForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			try {
				await auth.deleteAccount(f.data.password);
				await finishDeleted();
			} catch (e) {
				toast.error(errorMessage(e, ACCOUNT_ERROR.deleteAccount));
			}
		}
	});
	const { form: pwData, enhance: pwEnhance, submitting: pwSubmitting } = pwForm;

	// ── Typed-phrase path: OAuth-only accounts with no password ────────────────
	const ConfirmForm = z.object({
		confirmation: z.string().refine((v) => v.trim().toLowerCase() === DELETE_ACCOUNT_PHRASE, {
			message: `Type "${DELETE_ACCOUNT_PHRASE}" to confirm.`
		})
	});
	const confirmForm = superForm(defaults(zod4(ConfirmForm)), {
		SPA: true,
		resetForm: false,
		validators: zod4Client(ConfirmForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			if (onDevice) {
				await eraseDevice();
				return;
			}
			try {
				await auth.deleteAccountWithConfirmation(f.data.confirmation);
				await finishDeleted();
			} catch (e) {
				toast.error(errorMessage(e, ACCOUNT_ERROR.deleteAccount));
			}
		}
	});
	const { form: confirmData, enhance: confirmEnhance, submitting: confirmSubmitting } = confirmForm;
</script>

<div class="mt-10 space-y-3 rounded-xl border border-destructive/40 p-4">
	<div class="space-y-1">
		<h2 class="flex items-center gap-2 font-medium text-destructive">
			<TriangleAlert class="size-4" />
			{onDevice ? 'Erase this device' : 'Delete account'}
		</h2>
		<p class="text-sm text-muted-foreground">
			{#if onDevice}
				Permanently erase this profile and everything stored on this device: your schedule, day
				adjustments, library and photos. This can't be undone.
			{:else}
				Permanently delete your account and everything in it: profile, schedule, day adjustments and
				photo. This can't be undone.
			{/if}
		</p>
	</div>
	<Button type="button" variant="destructive" size="sm" onclick={() => (open = true)}>
		{onDevice ? 'Erase this device' : 'Delete account'}
	</Button>
</div>

<!-- A form, not a bare confirm: it asks the owner to author a password or the
     confirmation phrase, validates what they typed, and — when a store sub is
     in play — carries a warning and its own action button too. Typed fields and
     a body that can outgrow a short screen are exactly what the platform-aware
     shell is for (AI.md), so this is a ResponsiveModal and not a Dialog. -->
<ResponsiveModal
	bind:open
	title={onDevice ? 'Erase this device?' : 'Delete your account?'}
	description={onDevice
		? "This permanently erases this profile and everything stored on this device. There's no undo."
		: "This permanently erases your profile, schedule, day adjustments and photo. There's no undo."}
	class="sm:max-w-md"
>
	<div class="space-y-4">
		{#if storeBilled}
			<!-- Warns, never blocks (Apple 5.1.1(v)): we cannot cancel a store sub
			     for the user, so say it plainly before the account disappears. -->
			<Notice variant="warning">
				<p class="text-sm">
					Your Pendi AI subscription is billed through {storeName}. Deleting your Pendi account does
					not cancel it – {storeName} will keep charging you. Cancel it in your {storeName}
					subscriptions first.
				</p>
				{#if devicePlatform === storeBilled}
					<Button
						type="button"
						variant="outline"
						size="sm"
						onclick={manageInStore}
						disabled={managing}
					>
						{managing ? 'Opening…' : `Manage in ${storeName}`}
					</Button>
				{/if}
			</Notice>
		{/if}

		{#await passwordCheck}
			<p class="text-sm text-muted-foreground">One moment…</p>
		{:then hasPassword}
			<!-- Which confirmation we ask for is only known once the account's
			     providers are in, so this line lives with the field it describes
			     rather than in the header, which takes a resolved string. -->
			<p class="text-sm text-muted-foreground">
				{#if hasPassword}
					Enter your password to confirm.
				{:else}
					Type <span class="font-medium text-foreground">{DELETE_ACCOUNT_PHRASE}</span> to confirm.
				{/if}
			</p>
			{#if hasPassword}
				<form method="POST" use:pwEnhance class="space-y-4">
					<Form.Field form={pwForm} name="password">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label>Password</Form.Label>
								<Input
									{...props}
									type="password"
									autocomplete="current-password"
									bind:value={$pwData.password}
									placeholder="Your password"
								/>
							{/snippet}
						</Form.Control>
						<Form.FieldErrors />
					</Form.Field>

					<div class="flex justify-end gap-2">
						<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
						<Form.Button variant="destructive" disabled={$pwSubmitting}>
							{$pwSubmitting ? 'Deleting…' : 'Delete my account'}
						</Form.Button>
					</div>
				</form>
			{:else}
				<form method="POST" use:confirmEnhance class="space-y-4">
					<Form.Field form={confirmForm} name="confirmation">
						<Form.Control>
							{#snippet children({ props })}
								<Form.Label>Type <span class="font-mono">{DELETE_ACCOUNT_PHRASE}</span></Form.Label>
								<Input
									{...props}
									autocomplete="off"
									bind:value={$confirmData.confirmation}
									placeholder={DELETE_ACCOUNT_PHRASE}
								/>
							{/snippet}
						</Form.Control>
						<Form.FieldErrors />
					</Form.Field>

					<div class="flex justify-end gap-2">
						<Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
						<Form.Button variant="destructive" disabled={$confirmSubmitting}>
							{#if $confirmSubmitting}
								{onDevice ? 'Erasing…' : 'Deleting…'}
							{:else}
								{onDevice ? 'Erase everything' : 'Delete my account'}
							{/if}
						</Form.Button>
					</div>
				</form>
			{/if}
		{/await}
	</div>
</ResponsiveModal>
