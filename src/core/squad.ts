import { uiState } from './UIState.svelte';

const seats = ['#7ae9ff', '#ffca78', '#d1acff', '#7effbc'].map((color, index) => ({
  number: index + 1,
  color,
}));

/** A badge belongs to a seat, independent of a pilot's callsign, ship or host role. */
export function squadSeat(connectionId: string) {
  const players = uiState.lobby.players;
  const index = players.findIndex((player) => player.connectionId === connectionId);
  return seats[players[index]?.slot ?? index] ?? seats[0];
}
