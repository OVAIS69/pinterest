import { makeFixtures, startMock, ORIGIN } from "./mock-pinterest";
makeFixtures();
startMock().then(() => console.log("stand-in Pinterest listening on", ORIGIN));
