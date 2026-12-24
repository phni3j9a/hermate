import { StackActions } from '@react-navigation/native';
import { createContext } from 'react';

// This context is scoped to one signed-in Main navigator, including its custom tab bar.
export const InHub = createContext(false);

/** 「Hub に戻る」: back to HubHome even when other Hub features were opened on top (bubbles up from nested stacks). */
export const BACK_TO_HUB = StackActions.popTo('HubHome');
