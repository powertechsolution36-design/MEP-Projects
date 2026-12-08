/*
 * Opening a PDF the server built -- a quotation, an AMC letter, a
 * service report.
 *
 * Owner, 8 Dec 2026: "i am not able to view quotation in the project if
 * i tap on open the quotation the app closes."
 *
 * It was Linking.openURL, which hands the address to Android and lets
 * it decide. Android hands a PDF to whatever will take it: a browser
 * that downloads the file and shows nothing, a viewer that is not
 * installed, or a chooser. Whatever happens, THIS app goes to the
 * background, and Android is free to stop it while it is there -- which
 * is what "the app closes" is. Coming back then starts it from the
 * splash screen with the project sheet gone.
 *
 * openBrowserAsync opens a Custom Tab instead: it belongs to this app,
 * it sits on top of it, the app never leaves the foreground, and Back
 * returns to exactly the screen that opened it. If the Custom Tab is
 * not available on a particular phone it falls back to the old
 * behaviour rather than failing.
 */
import { Linking, Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { colour } from '../theme';

export async function openDocument(url) {
  if (!url) throw new Error('There is no link to open.');
  if (Platform.OS === 'web') {
    await Linking.openURL(url);
    return;
  }
  try {
    await WebBrowser.openBrowserAsync(url, {
      toolbarColor: colour.ink || '#121826',
      controlsColor: colour.brand,
      enableBarCollapsing: true,
      showTitle: true,
    });
  } catch {
    /* No Custom Tab on this phone: let Android deal with it as before,
       which is worse but is better than nothing happening at all. */
    await Linking.openURL(url);
  }
}
