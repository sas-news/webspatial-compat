/*! VirtualKeyboard-VR-Ready 1.0.1 (c) 2020 Erik Sombroek, MIT. Modified; see README.md. */
import {loadSVGs} from './svgs'
import * as layout from './layout'
import * as events from './events'
import * as helper from './helper'
import * as collision from './collision'
import config from './config'
import element from './dom'
import draw from './drawing';
import state from './state';

export {events};

export const getCanvas = ()=>element;

export const getActiveElement = ()=>state.activeElement;

export const selectLanguage = layout.selectLanguage;

export const setLayout = layout.setLayout;

export const setScreenSizeInPixels = layout.setScreenSizeInPixels;

export const setScreenSizeFromAspectRatio = layout.setScreenSizeFromAspectRatio;

export const setMouseDown = (bool, x, y)=>{
	state.mouseDown = bool;

	if(x !== undefined) setMousePos(x, y);
	else setMousePos(state.mousePos.x, state.mousePos.y);

}

export const setMousePosFromUV = (x, y)=>{
	setMousePos(element.width*x, element.height*y);
}

export const setMousePos = (x, y)=>{
	state.mousePos.x = x;
	state.mousePos.y = y;

	let foundKey;
	if(state.keyPopup) foundKey = collision.checkPopupKeyCollision();
	if(!foundKey) foundKey = collision.checkKeyboardCollision();

	if(!foundKey && state.activeElement){
		collision.clearActiveElement();
		collision.clearHoldTimeout();
		state.stateChange = true;
	}
	state.previousMouseState = state.mouseDown;
	if(state.stateChange) draw();
}

export const setTextureDirty = bool => {state.textureDirty = bool};

export const getTextureDirty = ()=>state.textureDirty;

export const getLanguage = ()=>state.selectedLanguage;

export const init = _config =>{

	Object.assign(config, _config);
	layout.init();
	layout.setScreenSizeFromAspectRatio();
	layout.selectLanguage(config.language);

	loadSVGs().then(()=>{
		draw();
	})


}

// Flicking up from a key of the first row, without waiting for the popup.
export const flickUp = ()=>{
	if(!state.keyPopup && state.activeElement && state.activeElement.down && state.activeElement.extra) collision.openPopup();
}

export const getBoardTop = ()=>helper.calculateStartY()-state.margin;

export const locateKey = char=>{
	for(const row of state.layout) for(const key of row){
		if(key.char !== char || !key.pos) continue;
		const width = state.buttonSize*(key.w || 1);
		return {x:key.pos.x+width/2, y:key.pos.y+state.buttonHeight/2};
	}
	return null;
}
