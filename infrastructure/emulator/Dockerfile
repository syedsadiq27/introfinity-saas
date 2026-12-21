FROM node:24-alpine

RUN apk add --no-cache openjdk25-jre-headless \
  && npm install -g firebase-tools@16.0.1 \
  && firebase --version \
  && java -version

WORKDIR /firebase

COPY entrypoint.sh /firebase/entrypoint.sh
RUN chmod +x /firebase/entrypoint.sh

EXPOSE 4000 4400 8080 9099 9199

ENTRYPOINT ["/firebase/entrypoint.sh"]
