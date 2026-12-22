import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin } from "@pixiv/three-vrm";
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from "@pixiv/three-vrm-animation";

const CELL = { width: 260, height: 340 };
const COLUMNS = 8;
const LABEL_HEIGHT = 26;

const loader = new GLTFLoader();
loader.register((parser) => new VRMLoaderPlugin(parser));
loader.register((parser) => new VRMAnimationLoaderPlugin(parser));

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(CELL.width, CELL.height);
renderer.setClearColor(0xe8e8ee);

async function drawSheet(character, clips, yawDegrees) {
  const vrm = (await loader.loadAsync(`/avatars/${character}.vrm`)).userData.vrm;
  const scene = new THREE.Scene();
  scene.add(vrm.scene, new THREE.HemisphereLight(0xffffff, 0x666677, 2.4), new THREE.GridHelper(2, 8, 0x888899, 0xbbbbcc));
  const camera = new THREE.PerspectiveCamera(30, CELL.width / CELL.height, 0.05, 20);
  const yaw = (yawDegrees * Math.PI) / 180;
  camera.position.set(Math.sin(yaw) * 3.9, 1.25, Math.cos(yaw) * 3.9);
  camera.lookAt(0, 0.9, 0);
  const sheet = document.createElement("canvas");
  sheet.width = CELL.width * COLUMNS;
  sheet.height = (CELL.height + LABEL_HEIGHT) * clips.length;
  const paint = sheet.getContext("2d");
  paint.fillStyle = "#ffffff";
  paint.fillRect(0, 0, sheet.width, sheet.height);
  paint.font = "18px sans-serif";
  for (const [row, name] of clips.entries()) {
    const gltf = await loader.loadAsync(`/animations/${name}.vrma`);
    const clip = createVRMAnimationClip(gltf.userData.vrmAnimations[0], vrm);
    const mixer = new THREE.AnimationMixer(vrm.scene);
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    const top = row * (CELL.height + LABEL_HEIGHT);
    for (let column = 0; column < COLUMNS; column += 1) {
      const time = (clip.duration * (column + 0.5)) / COLUMNS;
      action.reset().play();
      mixer.setTime(time);
      vrm.update(0);
      renderer.render(scene, camera);
      paint.drawImage(renderer.domElement, column * CELL.width, top + LABEL_HEIGHT);
      paint.fillStyle = "#111111";
      paint.fillText(`${name} ${time.toFixed(1)}s`, column * CELL.width + 8, top + 19);
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(vrm.scene);
  }
  return sheet.toDataURL("image/png");
}

window.drawSheet = drawSheet;
