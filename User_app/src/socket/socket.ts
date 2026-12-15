import { io, Socket } from "socket.io-client";
import { SOCKET_URL } from "../config/env";


export const socket: Socket = io(SOCKET_URL, {
  autoConnect: false,  // Disable automatic connection, we will connect manually
  transports: __DEV__ ? ["polling", "websocket"] : ["websocket"],
});
