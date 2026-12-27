// The sign-in token belongs in the secure storage of the phone. Browsers have none.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const KEY = 'medivault_token';
const web = Platform.OS === 'web';
export const readToken = () => (web ? AsyncStorage.getItem(KEY) : SecureStore.getItemAsync(KEY)).catch(() => null);
export const writeToken = async (value: string | null) => {
  if (web) return value ? AsyncStorage.setItem(KEY, value) : AsyncStorage.removeItem(KEY);
  return value ? SecureStore.setItemAsync(KEY, value) : SecureStore.deleteItemAsync(KEY);
};
