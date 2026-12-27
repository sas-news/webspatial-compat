import * as helper from './helper';
import * as events from './events'
import * as layout from './layout'
import element from './dom'
import state from './state';
import config from './config'
import draw from './drawing';

export const checkKeyboardCollision = ()=>{
	const {x, y} = state.mousePos;
	const startY = helper.calculateStartY();
	const rowIndex = Math.floor((y-startY)/(state.buttonHeight+state.margin));
	const row = state.layout[rowIndex];
	if(!row) return;
	let searchX = state.margin + helper.calculateKeyboardOffset()+helper.calculateRowOffset(rowIndex);
	for(let i = 0; i<row.length; i++){
		const key = row[i];
		let buttonWidth = key.w ? key.w : 1.0;

		let widthSize = state.buttonSize*buttonWidth;
		widthSize += (buttonWidth-1)*state.margin;

		let aboveStartX = x>searchX;
		searchX += widthSize +state.margin;

		// the gap next to a key belongs to it: a press must not get lost there
		if(aboveStartX && x<searchX){
			if(!state.activeElement || state.activeElement !== key || (state.activeElement.down !== state.mouseDown)){
				if(state.activeElement === key && state.activeElement.down && !state.mouseDown) return keyPress(state.activeElement);
				clearActiveElement();
				state.activeElement = key;
				state.activeElement.hover = true
				state.activeElement.down = state.mouseDown;
				if(state.activeElement.down) setHoldTimeout();
				else clearHoldTimeout();
				state.stateChange = true;
			}
			// we found a key, return
			return state.activeElement;
		};
	}
}
export const checkPopupKeyCollision = ()=>{
	if(!state.activeElement || !state.activeElement.extra) return;

	if(!state.mouseDown){
		// key down event
		keyPress(state.activePopupElement);
		return true;
	}

	const {x, y} = state.mousePos;
	const {pos} = state.activeElement;

	const {startX, startY, keyArr, popupWidth, popupHeight} = helper.getPopupKeyInfo(pos, [...state.activeElement.extra]);

	let closestKey = null;
	let closestLength = Number.POSITIVE_INFINITY;

	let ty = startY+state.buttonHeight/2;
	for(let i = 0; i<keyArr.length; i++){
		const row = keyArr[i];
		let tx = startX+state.buttonSize/2;
		for(let j = 0; j<row.length; j++){
			const key = row[j];

			const length = helper.getDistance({x, y}, {x:tx, y:ty});

			if(length<closestLength){
				 closestKey = key;
				 closestLength = length;
			}

			tx+= state.buttonSize;
		}
		ty -= state.buttonHeight;
	}

	if(!state.activePopupElement || state.activePopupElement !== closestKey || (state.activePopupElement.down !== state.mouseDown)){
		clearActivePopupElement();
		state.activePopupElement = closestKey;
		state.activePopupElement.hover = true;
		state.activePopupElement.down = true;
		state.stateChange = true;
	}

	// a popup stays until the release; its closest key is chosen from anywhere
	if(config.keepPopup) return true;

	// inside big rectangle
	if((x > startX && x<startX+popupWidth) &&
	(y> startY-state.buttonHeight*(keyArr.length-1) && y< startY-state.buttonHeight*(keyArr.length-1)+popupHeight)){
	   return true;
	}
	// inside small rectangle
	if((x > pos.x && x<pos.x+state.buttonSize) &&
		(y > pos.y-state.buttonHeight && y<pos.y+state.buttonHeight)){
			return true;
		}
	return false;
}
export const clearActiveElement = ()=>{
	if(state.activeElement){
		state.activeElement.hover = false;
		state.activeElement.down = false;
		state.activeElement = null;
	}
}

const clearActivePopupElement = ()=>{
	if(state.activePopupElement){
		state.activePopupElement.hover = false;
		state.activePopupElement.down = false;
		state.activePopupElement = null;
	}
}

export const clearHoldTimeout = ()=>{
	if(state.holdTimeout) clearTimeout(state.holdTimeout);
	if(state.bkspInterval) clearInterval(state.bkspInterval);

	state.keyPopup = false;
}

const setHoldTimeout = ()=>{
	clearHoldTimeout();
	state.holdTimeout = setTimeout(openPopup, config.holdPopupTime);
}

export const openPopup = ()=>{
		clearTimeout(state.holdTimeout);
		state.keyPopup = true;
		clearActivePopupElement();
		checkPopupKeyCollision();
		draw();
		if(state.activeElement && state.activeElement.char === 'bksp'){
			state.bkspInterval = setInterval(()=>{
				if(state.activeElement){
					events.dispatchEvent(state.activeElement);
				}
			}, config.bkspIntervalTime);
		}
}

export const keyPress = key =>{
	clearActivePopupElement();
	clearActiveElement();
	clearHoldTimeout();

	events.dispatchEvent(key, state.shiftDown);

	switch(key.char){
		case 'abc':
			layout.setLayout(state.selectedLanguage);
		break;
		case '!?#':
		case '?123':
			layout.setLayout('num');
		break;
		case '=\\<':
			layout.setLayout('sym');
		break;
		case '1234':
			layout.setLayout('nump');
		break;
		case 'shift':
			if(!state.permaShift && Date.now()-state.shiftDownTime<config.shiftDoubleTapTimeout){
				state.shiftDown = true;
				state.permaShift = true;
				state.shiftDownTime = 0;
			}else{
				state.shiftDown = !state.shiftDown;
				state.permaShift = false;
				state.shiftDownTime = Date.now();
			}
			state.stateChange = true;

		break;
		case 'lang':
			for(let i = 0; i<config.languages.length; i++){
				if(config.languages[i] === state.selectedLanguage){
					let nextLanguage = i+1;
					if(!config.languages[nextLanguage]) nextLanguage = 0;
					layout.selectLanguage(config.languages[nextLanguage]);
					break;
				}
			}
		break;
		default:
			if(config.languages.includes(key.char.toLowerCase())){
				// we have a language
				layout.selectLanguage(key.char.toLowerCase());
			}else{
				if(state.shiftDown && !state.permaShift) state.shiftDown = false;

				state.stateChange = true;
			}
		break;
	}

	return key;
}
