FROM node:24-alpine

RUN apk add --no-cache openjdk25-jre-headless \
  && npm install -g firebase-tools@16.0.1 \
  && firebase --version \
  && java -version

WORKDIR /firebase

EXPOSE 4000 4400 8080 9099 9199

ENTRYPOINT ["firebase"]
CMD ["emulators:start", "--project", "demo-fast-and-fit", "--only", "auth,firestore,storage"]
