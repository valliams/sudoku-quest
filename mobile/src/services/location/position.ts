export type PositionResult =
  | { status: 'ok'; latitude: number; longitude: number }
  | { status: 'denied' }
  | { status: 'unavailable' };

/** About 1 km: enough to find a district, too coarse to find a home. */
const round = (degrees: number) => Math.round(degrees * 100) / 100;

/** Asks for the approximate location once. The server turns it into a district and discards it. */
export async function getApproximatePosition(): Promise<PositionResult> {
  try {
    const Location = await import('expo-location');
    if (!(await Location.requestForegroundPermissionsAsync()).granted) return { status: 'denied' };
    const { coords } =
      (await Location.getLastKnownPositionAsync()) ??
      (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Lowest }));
    return { status: 'ok', latitude: round(coords.latitude), longitude: round(coords.longitude) };
  } catch {
    return { status: 'unavailable' };
  }
}
