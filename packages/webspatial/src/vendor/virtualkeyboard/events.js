import EventDispatcher from './EventDispatcher'
import config from './config'
import state from './state';

export const dispatcher = new EventDispatcher();

export const addEventListener = (type, listener) => {
	dispatcher.addEventListener(type, listener);
}
export const removeEventListener = (type, listener) => {
	dispatcher.removeEventListener(type, listener);
}
export const dispatchEvent = (key, shiftDown) =>{
	let char = null;
	let keyName = key.char;
	if((key.char.length <= 2) && !config.languages.includes(key.char.toLowerCase())) char = shiftDown ? key.char.toUpperCase() : key.char;

	if(key.char === 'space') char = ' ';
	dispatcher.dispatchEvent({type:KEYDOWN, key:keyName, char});
}

export const KEYDOWN = 'keyDown';
