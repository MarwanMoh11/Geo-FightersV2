<script lang="ts">
  import { tick } from 'svelte';
  import { MAX_PLAYERS, ROOM_PATTERN } from '../../../shared/protocol.js';
  import { uiState, saveLocal, showToast } from '../../core/UIState.svelte';
  import { squadSeat } from '../../core/squad';
  import { playMenuClick, resumeAudioContext } from '../../core/audio';
  import { haptics } from '../../core/haptics';
  import { CHARACTERS, getCharacter } from '../../core/CharacterRegistry';
  import { getUnlockCondition, isCharacterUnlocked } from '../../core/ProgressManager';
  import {
    hostRoom,
    joinRoom,
    disconnectNetwork,
    setLobbyState,
    releaseReservation,
    startPartyGame,
    getLocalConnectionId,
  } from '../../core/network';
  import Icon from '../Icon.svelte';
  import FighterArt from './FighterArt.svelte';
  import InviteQR from './InviteQR.svelte';

  let { onback }: { onback: () => void } = $props();
  let code = $state('');
  let waiting = $state(0);
  let invalid = $state('');
  let copied = $state('');
  let qrOpen = $state(false);
  let qrButton = $state<HTMLButtonElement>();
  let editingName = $state(false);
  let draftName = $state('');
  let codeInput = $state<HTMLInputElement>();
  let nameInput = $state<HTMLInputElement>();
  let nameButton = $state<HTMLButtonElement>();
  let releaseDialog: HTMLDialogElement;
  let pending = $state.raw<{
    room: string;
    connectionId: string;
    reservation: number;
    seat: number;
    name: string;
  }>();
  let panel: HTMLDivElement;
  let players = $derived(uiState.lobby.players);
  let me = $derived(players.find((p) => p.connectionId === getLocalConnectionId()));
  let ready = $derived(players.length >= 2 && players.every((p) => p.online !== false && p.ready));
  let connected = $derived(uiState.networkStatus === 'in_lobby');
  let reconnecting = $derived(uiState.networkStatus === 'reconnecting');
  let valid = $derived(ROOM_PATTERN.test(code));
  const web = location.protocol === 'https:' || location.protocol === 'http:';
  const canShare = web && typeof navigator.share === 'function';
  // A phone opening a loopback invite would connect to itself. LAN hosts
  // and publicly hosted games can both share a scannable link.
  const canScan =
    web && !/^(?:localhost\.?|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/i.test(location.hostname);
  const errorId = $props.id();
  const qrId = errorId + '-qr';

  $effect(() => {
    // Keep the code from a one-use invite available for a manual retry.
    if (uiState.joiningCode) code = uiState.joiningCode;
    if (uiState.networkStatus !== 'connecting') return;
    waiting = 0;
    const started = Date.now();
    const timer = setInterval(() => {
      waiting = Math.floor((Date.now() - started) / 1000);
    }, 1000);
    return () => clearInterval(timer);
  });

  function cancelConnection() {
    feedback();
    disconnectNetwork();
  }

  type Pilot = (typeof uiState.lobby.players)[number];
  function canRelease(p: Pilot): p is Pilot & { reservation: number } {
    return (
      connected &&
      !uiState.lobby.started &&
      uiState.isHost &&
      me?.isHost === true &&
      p.connectionId !== me.connectionId &&
      !p.isHost &&
      p.online === false &&
      Number.isSafeInteger(p.reservation)
    );
  }

  function askRelease(p: Pilot) {
    if (!canRelease(p)) return;
    pending = {
      room: uiState.roomCode,
      connectionId: p.connectionId,
      reservation: p.reservation,
      seat: squadSeat(p.connectionId).number,
      name: p.name,
    };
  }

  // A second disconnect can reserve the same seat for the same pilot.
  // Never carry a confirmation across that boundary or a host change.
  const stillReserved = $derived.by(() => {
    const target = pending;
    if (!target || target.room !== uiState.roomCode) return false;
    const pilot = players.find((p) => p.connectionId === target.connectionId);
    return (
      pilot &&
      canRelease(pilot) &&
      pilot.reservation === target.reservation &&
      squadSeat(pilot.connectionId).number === target.seat
    );
  });

  function closeRelease() {
    releaseDialog.close();
    pending = undefined;
    if (connected && document.activeElement === document.body)
      nameButton?.focus({ preventScroll: true });
  }

  function confirmRelease() {
    if (pending && stillReserved) releaseReservation(pending.connectionId, pending.reservation);
    closeRelease();
    // The original button disappears when the server frees the seat.
    nameButton?.focus({ preventScroll: true });
  }

  $effect(() => {
    if (!pending) return;
    if (!stillReserved) closeRelease();
    else if (!releaseDialog.open) releaseDialog.showModal();
  });

  $effect(() => {
    // Follow panel changes without opening the mobile keyboard before a tap.
    const status = uiState.networkStatus;
    if (status !== 'in_lobby') {
      editingName = false;
      copied = '';
      qrOpen = false;
    }
    panel?.focus({ preventScroll: true });
  });

  function feedback() {
    playMenuClick();
    haptics.select();
  }

  function start(host: boolean) {
    if (!uiState.engineReady || uiState.networkStatus !== 'disconnected') return;
    if (!host && !valid) {
      validateCode();
      codeInput?.focus();
      return;
    }
    feedback();
    void resumeAudioContext();
    uiState.networkError = '';
    saveName(uiState.playerName.trim());
    if (host) hostRoom();
    else joinRoom(code);
  }

  function saveName(name: string) {
    uiState.playerName = name;
    saveLocal('geo_player_name', name.trim());
  }

  async function editName() {
    draftName = me?.name ?? '';
    editingName = true;
    await tick();
    nameInput?.select();
  }

  async function finishEdit(save: boolean) {
    if (save) {
      if (!draftName.trim()) return;
      saveName(draftName.trim());
      setLobbyState({ name: uiState.playerName });
    }
    editingName = false;
    await tick();
    nameButton?.focus({ preventScroll: true });
  }

  function validateCode() {
    if (valid) return;
    invalid =
      code.length < 4
        ? 'Enter the four characters from your friend’s room.'
        : 'Room codes never use I, O, 0 or 1. Check the code and try again.';
  }

  function setCode(value: string) {
    // Pasting an invite is equivalent to typing its code. Other URL fields,
    // including the origin and any custom server, are deliberately ignored.
    const invited = value.match(/[?&]join=([^&#]*)/i);
    code = (invited?.[1] ?? value)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 4);
    if (codeInput) codeInput.value = code;
    invalid = '';
    uiState.networkError = '';
    if (code.length === 4 && !valid) validateCode();
  }

  function leave() {
    feedback();
    disconnectNetwork();
    uiState.networkError = '';
    onback();
  }

  function pick(id: string) {
    if (!isCharacterUnlocked(id)) {
      showToast(getUnlockCondition('character', id)?.description ?? 'Keep playing to unlock.');
      return;
    }
    feedback();
    saveLocal('geo_selected_character', JSON.stringify(id));
    setLobbyState({ character: id });
  }

  function confirm() {
    if (
      pending ||
      qrOpen ||
      !uiState.engineReady ||
      !me ||
      !connected ||
      (uiState.isHost && !ready)
    )
      return;
    feedback();
    if (uiState.isHost) startPartyGame();
    else setLobbyState({ ready: !me.ready });
  }

  function inviteLink() {
    // Preserve subdirectory hosting without sharing query parameters or fragments.
    const invite = new URL(location.origin);
    invite.pathname = location.pathname;
    invite.searchParams.set('join', uiState.roomCode);
    return invite.href;
  }

  async function toggleQR() {
    feedback();
    qrOpen = !qrOpen;
    await tick();
    qrButton?.focus();
  }

  async function share() {
    const room = uiState.roomCode;
    try {
      await navigator.share({
        title: 'GeoFighters',
        text: 'Join my GeoFighters squad · Room ' + room,
        url: inviteLink(),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (connected && room === uiState.roomCode) await copy(true);
    }
  }

  async function copy(link: boolean) {
    const text = link && web ? inviteLink() : uiState.roomCode;
    try {
      await navigator.clipboard.writeText(text);
      copied = '';
      showToast(link ? 'Invite link copied' : 'Room code copied');
    } catch {
      copied = text;
      await tick();
      panel?.querySelector<HTMLInputElement>('.fallback-copy')?.select();
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Enter' && event.repeat && (pending || qrOpen || event.target === qrButton))
      event.preventDefault();
    if (event.repeat || event.isComposing || event.defaultPrevented) return;
    if (event.key === 'Escape' && pending) {
      event.preventDefault();
      closeRelease();
      return;
    }
    if (event.key === 'Escape' && qrOpen) {
      event.preventDefault();
      void toggleQR();
      return;
    }
    if (event.key === 'Escape' && editingName) {
      void finishEdit(false);
      return;
    }
    if (event.key === 'Escape' && uiState.networkStatus === 'disconnected') leave();
    else if (event.key === 'Escape' && uiState.networkStatus === 'connecting') cancelConnection();
    if (event.key === 'Enter' && event.target === panel && connected && !editingName) confirm();
  }
</script>

<svelte:window onkeydown={onKeyDown} />

<div class="party-ui" role="region" aria-label="Online co-op" bind:this={panel} tabindex="-1">
  {#if uiState.networkStatus === 'disconnected'}
    <div class="mp-panel">
      <h2>Play with friends</h2>
      <p>Invite 1–3 friends or enter a room code.</p>
      <label class="ui-field">
        <span>Call sign</span>
        <input
          class="ui-input"
          type="text"
          maxlength="12"
          placeholder="PLAYER"
          value={uiState.playerName}
          oninput={(event) => saveName(event.currentTarget.value)}
          autocomplete="off"
          spellcheck="false"
          onkeydown={(event) => {
            if (event.key === 'Enter' && !event.isComposing) codeInput?.focus();
          }}
        />
      </label>
      <button
        class="ui-btn primary lg block"
        disabled={!uiState.engineReady}
        onclick={() => start(true)}
      >
        <Icon name="friends" />
        {uiState.engineReady ? 'Host a lobby' : 'Preparing arena…'}
      </button>
      <div class="divider">or join a party</div>
      <form
        class="join-row"
        onsubmit={(event) => {
          event.preventDefault();
          start(false);
        }}
      >
        <input
          bind:this={codeInput}
          type="text"
          value={code}
          oninput={(event) => setCode(event.currentTarget.value)}
          onkeydown={(event) => {
            if (event.key === 'Enter' && !event.isComposing && !valid) {
              event.preventDefault();
              validateCode();
            }
          }}
          placeholder="CODE"
          class="ui-input code-input tnum"
          aria-label="Room code"
          aria-invalid={!!invalid}
          aria-describedby={invalid || uiState.networkError ? errorId : undefined}
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          enterkeyhint="go"
        />
        <button type="submit" class="ui-btn join" disabled={!uiState.engineReady || !valid}
          >Join</button
        >
      </form>
      {#if invalid || uiState.networkError}
        <p class="error" role="alert" id={errorId}>{invalid || uiState.networkError}</p>
      {/if}
      <details>
        <summary>Advanced</summary>
        <label class="ui-field">
          <span>Signaling server</span>
          <input
            class="ui-input server-input"
            type="url"
            autocapitalize="none"
            spellcheck="false"
            placeholder="Automatic"
            value={uiState.customServerUrl}
            oninput={(e) => {
              uiState.customServerUrl = e.currentTarget.value.trim();
              saveLocal('geo_server_url', uiState.customServerUrl);
            }}
          />
        </label>
      </details>
      <button class="ui-btn ghost block" onclick={leave}>Back</button>
    </div>
  {:else if connected}
    <div class="lobby-panel" class:scanning={qrOpen}>
      <div class="lobby-heading">
        <h2>Party lobby</h2>
        <span class="tnum"
          >{uiState.arenaId === 'data_core' ? 'Data Core' : 'The Pit'} · Corruption {uiState.corruption}</span
        >
      </div>
      {#if !uiState.canRematch}
        <p class="legacy" role="status">Older party server · Reconnect and rematch unavailable</p>
      {/if}
      <div class="share" class:native={canShare} class:scannable={canScan}>
        <button
          class="code-box"
          onclick={() => copy(false)}
          title="Copy room code"
          aria-label="Copy room code {uiState.roomCode}"
        >
          <span>Room code</span><b class="lobby-code tnum">{uiState.roomCode}</b><Icon
            name="copy"
          />
        </button>
        {#if web}
          <button
            class="ui-btn invite"
            onclick={() => copy(true)}
            aria-label="Copy invite"
            title="Copy invite"><Icon name="link" /><span>Copy invite</span></button
          >
        {/if}
        {#if canShare}
          <button class="ui-btn" onclick={share} aria-label="Share invite" title="Share invite"
            ><Icon name="share" /></button
          >
        {/if}
        {#if canScan}
          {@const label = qrOpen ? 'Hide invite QR code' : 'Show invite QR code'}
          <button
            type="button"
            class="ui-btn qr-toggle"
            bind:this={qrButton}
            aria-label={label}
            title={label}
            aria-controls={qrOpen ? qrId : undefined}
            aria-expanded={qrOpen}
            onclick={toggleQR}
          >
            <Icon name="qr" /><span>QR</span>
          </button>
        {/if}
      </div>
      {#if uiState.customServerUrl}
        <p class="legacy">
          Friends need the same server in Advanced. Invites only include the room code.
        </p>
      {/if}
      {#if copied}
        <input
          class="ui-input fallback-copy"
          aria-label="Select and copy invite"
          value={copied}
          readonly
          onfocus={(e) => e.currentTarget.select()}
        />
      {/if}
      {#if qrOpen}
        <div class="scan-heading">
          <h3>Scan to join</h3>
          <p role="status" class="tnum">{players.length} of {MAX_PLAYERS} in party</p>
        </div>
        <div class="lobby-actions scan-code" id={qrId}>
          <InviteQR url={inviteLink()} code={uiState.roomCode} />
        </div>
        <button type="button" class="ui-btn back" onclick={toggleQR}>
          <Icon name="arrow" />Back to lobby
        </button>
      {:else}
        <div class="lobby-roster" aria-live="polite">
          {#each players as p (p.connectionId)}
            {@const seat = squadSeat(p.connectionId)}
            {@const fighter = getCharacter(p.character)}
            {@const local = p.connectionId === me?.connectionId}
            {@const reserved = canRelease(p)}
            <div
              class="lobby-row"
              class:reserved
              class:ready={p.ready && p.online !== false}
              data-seat={seat.number}
              style:--seat-color={seat.color}
            >
              <b class="seat-number" role="img" aria-label="Seat {seat.number}">{seat.number}</b>
              {#if local && editingName}
                <form
                  class="rename"
                  onsubmit={(event) => {
                    event.preventDefault();
                    void finishEdit(true);
                  }}
                >
                  <input
                    class="ui-input"
                    type="text"
                    maxlength="12"
                    aria-label="Call sign"
                    autocomplete="off"
                    spellcheck="false"
                    bind:this={nameInput}
                    bind:value={draftName}
                  />
                  <button class="ui-btn" disabled={!draftName.trim()} type="submit">Save</button>
                  <button class="ui-btn ghost" type="button" onclick={() => finishEdit(false)}
                    >Cancel</button
                  >
                </form>
              {:else}
                <span class="avatar"><FighterArt {fighter} /></span>
                {#snippet playerName()}
                  <span class="lobby-name">
                    <strong>{p.name}{local ? ' (you)' : ''}</strong>
                    {#if reserved}
                      <span class="lobby-ready">Offline</span>
                    {:else}
                      <span>{fighter.name}{p.isHost ? ' · Host' : ''}</span>
                    {/if}
                  </span>
                {/snippet}
                {#if local}
                  <button
                    class="edit-name"
                    bind:this={nameButton}
                    title="Edit call sign"
                    aria-label="Edit call sign, {p.name}"
                    onclick={editName}
                  >
                    {@render playerName()}
                    <Icon name="edit" />
                  </button>
                {:else}
                  {@render playerName()}
                {/if}
                {#if reserved}
                  <button
                    class="ui-btn free-seat"
                    aria-haspopup="dialog"
                    aria-label="Free seat {seat.number}, {p.name}"
                    onclick={() => askRelease(p)}>Free seat</button
                  >
                {:else}
                  <span class="lobby-ready"
                    >{p.online === false ? 'Offline' : p.ready ? 'Ready' : 'Choosing'}</span
                  >
                {/if}
              {/if}
            </div>
          {/each}
          {#each Array(Math.max(0, MAX_PLAYERS - players.length)) as _, i (i)}
            <div class="lobby-row empty"><Icon name="roster" />Open slot</div>
          {/each}
        </div>
        <div class="lobby-actions">
          <div class="lobby-chars" role="group" aria-label="Choose a fighter">
            {#each CHARACTERS as fighter (fighter.id)}
              {@const locked = !isCharacterUnlocked(fighter.id)}
              <button
                class="lobby-char-btn"
                class:locked
                aria-pressed={me?.character === fighter.id}
                title={locked
                  ? getUnlockCondition('character', fighter.id)?.description
                  : fighter.name}
                aria-label={locked ? `${fighter.name}, locked` : fighter.name}
                onclick={() => pick(fighter.id)}
              >
                <FighterArt {fighter} />
                {#if locked}<span><Icon name="lock" /></span>{/if}
              </button>
            {/each}
          </div>
          <button
            class="ui-btn lg block"
            class:primary={uiState.isHost ? ready : !me?.ready}
            disabled={!me || editingName || !uiState.engineReady || (uiState.isHost && !ready)}
            onclick={confirm}
          >
            {#if uiState.isHost}
              {players.length < 2
                ? 'Waiting for teammates…'
                : ready
                  ? `Start run · ${players.length} ready`
                  : players.some((p) => p.online === false)
                    ? 'Waiting for reconnect…'
                    : `${players.filter((p) => p.ready).length} of ${players.length} ready`}
            {:else}
              {me?.ready ? 'Cancel ready' : 'Ready up'}
            {/if}
          </button>
          <button class="ui-btn danger ghost block" onclick={leave}>Leave party</button>
        </div>
      {/if}
    </div>
  {:else}
    <div class="status-panel">
      <div class="spinner"></div>
      <h2>{reconnecting ? 'Reconnecting' : waiting >= 4 ? 'Waiting for server' : 'Connecting'}</h2>
      <p role="status">
        {reconnecting
          ? uiState.rejoinSeconds > 0
            ? `Seat held for ${uiState.rejoinSeconds}s`
            : 'Trying to recover your seat…'
          : waiting >= 55
            ? 'Still trying. Check your connection or cancel to try another server.'
            : waiting >= 4
              ? 'A sleeping party server can take about a minute to start. We’ll keep trying.'
              : 'Contacting the lobby server…'}
      </p>
      {#if !reconnecting && waiting >= 4}
        <span class="tnum" aria-hidden="true">{waiting}s elapsed</span>
      {/if}
      <button class="ui-btn ghost block" onclick={reconnecting ? leave : cancelConnection}
        >{reconnecting ? 'Leave party' : 'Cancel'}</button
      >
    </div>
  {/if}

  <dialog
    bind:this={releaseDialog}
    class="sheet release-dialog"
    role="alertdialog"
    aria-labelledby="{errorId}-seat"
    aria-describedby="{errorId}-reason"
    oncancel={(event) => {
      event.preventDefault();
      closeRelease();
    }}
  >
    {#if pending}
      <h2 id="{errorId}-seat">Free seat {pending.seat}?</h2>
      <p id="{errorId}-reason">
        <strong><bdi>{pending.name}</bdi></strong> is offline. They’ll need to join again if a seat is
        open.
      </p>
      <div class="release-actions">
        <button class="ui-btn" onclick={closeRelease}>Cancel</button>
        <button class="ui-btn danger" onclick={confirmRelease}>Confirm</button>
      </div>
    {/if}
  </dialog>
</div>

<style>
  .legacy {
    font-size: 12px;
    color: #ffd18b;
    margin: 0;
    text-align: center;
  }
  .party-ui {
    min-width: 0;
    width: 100%;
    outline: 0;
    border-radius: var(--r-lg);
    padding: clamp(0.9rem, 2.3dvh, 1.5rem);
    border: 1px solid #34547a;
    box-shadow:
      inset 0 1px 0 #e4faff18,
      0 20px 60px #0005;
    background: linear-gradient(140deg, #131e3afc, #080f22fa 70%);
    container-type: inline-size;
  }
  .mp-panel,
  .lobby-panel,
  .lobby-actions,
  .status-panel {
    display: flex;
    flex-direction: column;
    gap: clamp(0.55rem, 1.65dvh, 1rem);
  }
  h2 {
    font: 800 clamp(1rem, 5cqw, 1.45rem)/1.3 var(--font-heading);
    margin: 0;
  }
  p {
    font-size: var(--fs-body);
    color: #b8c8e1;
    margin: 0;
  }
  .ui-field {
    font-size: var(--fs-label);
    font-weight: 650;
    color: #cddcf7;
    gap: 0.45rem;
  }
  .ui-input {
    min-width: 0;
    font-size: 1rem;
    background: #090d20;
    border-color: #3b5473;
  }
  .ui-input::placeholder {
    color: #8194b6;
  }
  .ui-input:focus {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  .ui-input[aria-invalid='true'] {
    border-color: #ff8fac;
  }
  .ui-btn:focus-visible,
  summary:focus-visible,
  .edit-name:focus-visible {
    outline: 2px solid white;
    outline-offset: 2px;
  }
  .ui-btn:disabled {
    opacity: 0.65;
  }
  .join-row,
  .share,
  .lobby-heading {
    display: flex;
    gap: 0.55rem;
    align-items: stretch;
  }
  .code-input {
    flex: 1;
    min-width: 0;
    text-align: center;
    letter-spacing: 0.3em;
    text-indent: 0.3em;
    font-family: var(--font-mono);
  }
  .join {
    width: 32%;
    color: var(--color-primary);
    border-color: #39dfff99;
    font-size: var(--fs-body);
  }
  .divider {
    display: flex;
    align-items: center;
    gap: 0.9rem;
    font: 600 var(--fs-caption) var(--font-mono);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #a5b9d7;
  }
  .divider::before,
  .divider::after {
    content: '';
    flex: 1;
    height: 1px;
    background: #b4d6ff32;
  }
  summary {
    cursor: pointer;
    color: #b4c5df;
    font-size: var(--fs-label);
    line-height: var(--tap);
    list-style-position: inside;
  }
  .error {
    color: #ffafbd;
    line-height: 1.4;
    font-size: var(--fs-label);
    font-weight: 600;
  }
  .lobby-heading {
    align-items: center;
    justify-content: space-between;
  }
  .lobby-heading .tnum {
    font-size: var(--fs-caption);
    text-transform: uppercase;
    color: #b7ccee;
  }
  .share {
    /* On landscape phones the invite controls occupy just the left column. */
    container-type: inline-size;
  }
  .share .ui-btn {
    padding: 0.6rem 0.85rem;
    min-width: var(--tap);
  }
  .qr-toggle {
    color: var(--color-primary);
  }
  .qr-toggle :global(svg) {
    font-size: 1.33rem;
  }
  .qr-toggle[aria-expanded='true'] {
    border-color: var(--color-primary);
    background: #153959;
  }
  .scan-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.35rem;
    flex-wrap: wrap;
    margin-top: 0.3rem;
  }
  .scan-heading h3 {
    font: 700 0.95rem/1.3 var(--font-body);
    margin: 0;
  }
  .scan-heading p {
    color: #87e8ef;
    font: 600 0.77rem/1.3 var(--font-mono);
  }
  .back :global(svg) {
    transform: rotate(180deg);
    color: var(--color-primary);
  }
  .code-box,
  .lobby-char-btn {
    all: unset;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: var(--tap);
    cursor: pointer;
    border: 1px solid #87baff4f;
    background: #152445;
    border-radius: var(--r-md);
  }
  .code-box {
    flex: 1;
    gap: 0.65rem;
    color: var(--color-primary);
    text-align: center;
    padding: 0.45rem;
  }
  .code-box span {
    font-size: var(--fs-caption);
    color: #bbd8f6;
  }
  .lobby-code {
    font-size: 1.5rem;
    letter-spacing: 0.16em;
  }
  .lobby-roster {
    display: grid;
    gap: 0.38rem;
  }
  .lobby-row {
    --seat-size: 22px;
    --seat-font: 14px;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    border-radius: var(--r-md);
    padding: 0.25rem 0.85rem;
    background: #111c36;
    border: 1px solid #a2bfe328;
    font-size: var(--fs-label);
  }
  .avatar {
    width: 3.4rem;
    height: 2.4rem;
    flex: none;
  }
  .lobby-name {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .edit-name {
    all: unset;
    display: flex;
    min-width: 0;
    flex: 1;
    gap: 0.45rem;
    align-items: center;
    min-height: var(--tap);
    cursor: pointer;
    border-radius: var(--r-sm);
  }
  .edit-name .lobby-name {
    flex: 0 1 auto;
  }
  .edit-name :global(svg) {
    color: #97cef9;
    font-size: 1.05rem;
  }
  .edit-name:hover {
    color: var(--color-primary);
  }
  .rename {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }
  .rename .ui-input {
    flex: 1;
    padding-inline: 0.5rem;
  }
  .rename .ui-btn {
    padding-inline: 0.6rem;
  }
  .lobby-name strong {
    overflow-wrap: anywhere;
  }
  .lobby-name span {
    font: 500 var(--fs-caption) var(--font-mono);
    color: #b4c6e4;
  }
  .lobby-ready {
    font: 700 var(--fs-caption) var(--font-mono);
    color: #f6cb6d;
    text-transform: uppercase;
  }
  .ready .lobby-ready {
    color: var(--color-accent);
  }
  .reserved .lobby-ready {
    color: #ffca78;
    font-weight: 700;
  }
  .reserved strong {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .free-seat {
    flex: none;
    padding: 0.45rem 0.7rem;
    border-color: #ffca7855;
    color: #ffda9d;
    background: #ffbf550d;
  }
  .release-dialog {
    position: fixed;
    inset: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
    margin: auto;
    width: min(22rem, 100vw - var(--pad-left) - var(--pad-right));
    max-height: calc(100dvh - var(--pad-top) - var(--pad-bottom));
    border-radius: var(--r-lg);
    border-color: #ffca785c;
    color: var(--color-text-main);
    padding: 1.2rem;
    text-align: left;
  }
  .release-dialog::backdrop {
    background: var(--scrim);
  }
  .release-dialog h2 {
    font-size: var(--fs-title);
  }
  .release-dialog p {
    margin: 0.6rem 0 1rem;
    overflow-wrap: anywhere;
  }
  .release-dialog strong {
    color: #ffda9d;
  }
  .release-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
  }
  .empty {
    background: none;
    border-style: dashed;
    color: #8fa4c6;
    min-height: 2.5rem;
    justify-content: center;
    font-size: var(--fs-caption);
  }
  .lobby-chars {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    gap: 0.3rem;
  }
  .lobby-char-btn {
    position: relative;
    border-radius: var(--r-sm);
    padding: 0.25rem;
  }
  .lobby-char-btn[aria-pressed='true'] {
    border-color: var(--color-primary);
    background: #19415e;
  }
  .lobby-char-btn.locked {
    background: #14203b;
  }
  .lobby-char-btn.locked > :global(svg) {
    opacity: 0.3;
  }
  .lobby-char-btn span {
    position: absolute;
    font-size: 1.05rem;
    color: #d9e5ff;
  }
  .code-box:hover,
  .lobby-char-btn:hover {
    border-color: var(--color-primary);
  }
  .code-box:focus-visible,
  .lobby-char-btn:focus-visible {
    outline: 2px solid white;
    outline-offset: 2px;
  }
  .status-panel {
    align-items: center;
    padding: 1.5rem 0;
  }
  .spinner {
    width: 40px;
    height: 40px;
    margin-bottom: 0.75rem;
    border-radius: 50%;
    border: 3px solid #384670;
    border-top-color: var(--color-primary);
    animation: spin 1s linear infinite;
  }
  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation: none;
    }
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @container (max-width: 460px) {
    .scannable .code-box span,
    .native .qr-toggle span {
      display: none;
    }
  }
  @container (max-width: 360px) {
    .qr-toggle span,
    .native .invite span,
    .scannable .invite span {
      display: none;
    }
  }
  @container (max-width:393px) {
    .reserved .avatar {
      display: none;
    }
    .lobby-chars {
      grid-template-columns: repeat(4, 1fr);
    }
    .lobby-char-btn {
      height: var(--tap);
    }
    .code-box span {
      display: none;
    }
    .lobby-row {
      --seat-size: 18px;
      --seat-font: 12px;
      gap: 0.4rem;
      padding-inline: 0.55rem;
    }
    .share .ui-btn {
      padding: 0.6rem;
    }
    .share .lobby-code {
      font-size: 1.2rem;
    }
    .invite {
      font-size: 0.75rem;
    }
    .lobby-heading .tnum {
      font-size: 0.58rem;
    }
    .avatar {
      width: 2.4rem;
    }
  }
  @container (max-width: 290px) {
    .share {
      gap: 0.35rem;
    }
    .code-box {
      gap: 0.3rem;
      padding-inline: 0.25rem;
    }
    .avatar {
      display: none;
    }
    .rename .ui-btn {
      padding-inline: 0.4rem;
    }
  }
  @media (max-height: 660px) {
    .empty {
      display: none;
    }
    .party-ui {
      padding: 0.75rem;
    }
    .lobby-actions,
    .lobby-panel {
      gap: 0.4rem;
    }
  }
  @media (max-height: 560px) and (min-width: 541px) {
    .reserved .avatar {
      display: none;
    }
    .party-ui {
      padding: 0.75rem;
    }
    .mp-panel {
      gap: 0.4rem;
    }
    .lobby-panel {
      display: grid;
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
      column-gap: 1rem;
    }
    .lobby-panel > :not(.lobby-actions) {
      grid-column: 1;
    }
    .lobby-actions {
      grid-column: 2;
      grid-row: 1 / span 5;
      align-self: center;
    }
    .lobby-panel.scanning {
      align-items: center;
    }
    .scan-code {
      grid-row: 1 / span 7;
    }
    .scan-heading {
      grid-row: 6;
    }
    .back {
      grid-row: 7;
    }
    .lobby-chars {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .lobby-char-btn {
      height: clamp(44px, 14dvh, 68px);
    }
    .lobby-heading h2 {
      font-size: 1rem;
    }
    .lobby-heading .tnum {
      font-size: 0.62rem;
    }
    .share .ui-btn {
      padding: 0.5rem;
      font-size: 0.75rem;
    }
    .share .lobby-code {
      font-size: 1.15rem;
    }
    .code-box span {
      display: none;
    }
    .lobby-roster {
      gap: 0.15rem;
    }
    .lobby-row {
      padding: 0 0.55rem;
      gap: 0.42rem;
    }
    .avatar {
      width: 2.45rem;
    }
    .ui-btn.lg {
      min-height: var(--tap);
      padding: 0.55rem 0.7rem;
    }
    .mp-panel p:not(.error) {
      display: none;
    }
    .ui-field {
      gap: 0.2rem;
    }
  }
  @media (max-height: 370px) and (min-width: 541px) {
    .mp-panel {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.3rem;
    }
    .mp-panel > :not(details, .ghost) {
      grid-column: 1/-1;
    }
    details[open] {
      grid-column: 1/-1;
    }
    .party-ui {
      padding: 0.5rem;
    }
    .lobby-panel {
      column-gap: 0.5rem;
    }
    .lobby-actions .ui-btn.lg {
      font-size: var(--fs-body);
    }
  }
</style>
